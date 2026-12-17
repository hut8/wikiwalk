use chrono::{NaiveDate, Utc};
use futures::StreamExt;
use itertools::Itertools;
// use indicatif::{ProgressBar, ProgressStyle};
use reqwest::{
    header::{HeaderMap, HeaderValue},
    Client, StatusCode,
};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs::File, io::Write, path::Path};

use crate::api::create_http_client;

/// Look back this many days for the oldest dump
pub static OLDEST_DUMP: u64 = 60;

static DUMP_INDEX_URL: &str = "https://dumps.wikimedia.org/index.json";

pub async fn find_latest() -> Option<DumpStatus> {
    let client = create_http_client();
    let dump_index = match fetch_dump_index(&client).await {
        Ok(ix) => Some(ix),
        Err(err) => {
            log::error!("failed to fetch dump index: {err}");
            None
        }
    }
    .map(|ix| ix.wikis.enwiki)
    .and_then(|ix| match ix.jobs.done() {
        true => Some(ix),
        false => None,
    })
    .and_then(|mut ix| match ix.jobs.dump_date() {
        Some(date) => {
            ix.dump_date = date;
            Some(ix)
        }
        None => None,
    });

    if dump_index.is_some() {
        log::info!("found complete dump via index file");
        return dump_index;
    }

    let today = Utc::now().date_naive();
    for past_days in 0..OLDEST_DUMP {
        let date = today
            .checked_sub_days(chrono::Days::new(past_days))
            .unwrap();
        log::info!("checking dump for {date:?}");
        let date_fmt = date.format("%Y%m%d").to_string();
        match fetch_dump_status_for_date(&client, &date_fmt).await {
            Ok(status) => {
                log::info!("dump status: {status:?}");
                if status.jobs.done() {
                    log::info!("found most recent complete dump: {date:?}");
                    return Some(status);
                }
            }
            Err(err) => {
                // Most days have no dump, so only other errors are a problem
                let not_found = err
                    .downcast_ref::<reqwest::Error>()
                    .and_then(|err| err.status())
                    == Some(StatusCode::NOT_FOUND);
                if not_found {
                    log::info!("no dump for {date:?}");
                } else {
                    log::error!("failed to fetch dump status for {date:?}: {err}");
                }
            }
        }
    }
    None
}

async fn fetch_dump_index(client: &Client) -> Result<DumpIndex, anyhow::Error> {
    let response = client.get(DUMP_INDEX_URL).send().await?;
    Ok(response.error_for_status()?.json().await?)
}

pub async fn fetch_dump_status_for_date(
    client: &Client,
    date: &str,
) -> Result<DumpStatus, anyhow::Error> {
    let url_str = format!("https://dumps.wikimedia.org/enwiki/{date}/dumpstatus.json");
    log::info!("fetching dump status from: {url_str}");
    let mut dump_status: DumpStatus = client
        .get(url_str)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    dump_status.dump_date = date.to_owned();
    Ok(dump_status)
}

pub async fn fetch_dump(dump_dir: &Path, status: DumpStatus) -> Result<(), anyhow::Error> {
    log::info!("fetching dump for {status:?}");
    let client = create_http_client();
    let jobs = [
        status.jobs.redirect_table,
        status.jobs.page_table,
        status.jobs.pageprops_table,
        status.jobs.pagelinks_table,
        status.jobs.linktarget_table,
    ];

    let job_futures = jobs.into_iter().map(|j| fetch_job(dump_dir, &client, j));
    let stream = futures::stream::iter(job_futures).buffer_unordered(3);
    let job_results = stream.collect::<Vec<_>>().await;

    for job_status in job_results.iter() {
        match job_status {
            Ok(job_status) => {
                log::info!("job complete: {job_status:?}");
            }
            Err(err) => {
                log::error!("job error: {err:?}");
            }
        }
    }

    if job_results.iter().any(|f| f.is_err()) {
        return Err(anyhow::Error::msg("one or more jobs failed"));
    }

    Ok(())
}

pub fn absolute_dump_url(rel_url: &str) -> String {
    format!("https://dumps.wikimedia.org{rel_url}")
}

async fn fetch_job(
    dump_dir: &Path,
    client: &Client,
    job: JobStatus,
) -> Result<JobStatus, anyhow::Error> {
    std::fs::create_dir_all(dump_dir)?;
    for (file, file_info) in job.files.iter() {
        log::info!("fetching file: {file}");
        fetch_file(
            client,
            &absolute_dump_url(&file_info.url),
            dump_dir,
            file,
            file_info,
        )
        .await?;
    }
    Ok(job)
}

pub fn clean_dump_dir(dump_dir: &Path) {
    log::info!("cleaning dump directory: {}", dump_dir.display());
    std::fs::read_dir(dump_dir)
        .expect("read dump directory")
        .for_each(|e| {
            let entry = e.expect("read entry");
            let path = entry.path();
            if path.extension().is_some_and(|e| e != "gz") {
                log::debug!("skipping non-gz file: {}", path.display());
                return;
            }
            log::debug!("removing: {}", path.display());
            std::fs::remove_file(path).expect("remove file");
        });
}

pub async fn fetch_file(
    client: &Client,
    url: &str,
    dump_dir: &Path,
    basename: &String,
    file_info: &DumpFileInfo,
) -> Result<(), anyhow::Error> {
    let sink_path = dump_dir.join(basename);
    let total_size = file_info.size as u64;

    // Indicatif setup
    // FIXME: Replace with multiple progress bars
    // let pb = ProgressBar::new(total_size);
    // let style = ProgressStyle::default_bar()
    //     .template("{msg}\n{spinner:.green} [{elapsed_precise}] [{wide_bar:.cyan/blue}] {bytes}/{total_bytes} ({bytes_per_sec}, {eta})").expect("set progress bar style");
    // pb.set_style(style);
    // pb.set_message(basename.clone());

    // Partial resume support
    let offset = match std::fs::metadata(&sink_path) {
        Ok(metadata) if metadata.len() > total_size => {
            log::warn!(
                "{} is larger than expected; downloading it again",
                sink_path.display()
            );
            0
        }
        Ok(metadata) => {
            if metadata.len() == total_size {
                // pb.finish_with_message(format!(
                //     "{} already downloaded to {}",
                //     url,
                //     sink_path.clone().display()
                // ));
                log::info!(
                    "{sink_path} is already complete",
                    sink_path = sink_path.display()
                );
                return Ok(());
            }
            log::info!(
                "resuming download at byte {offset} to {sink_path}",
                offset = metadata.len(),
                sink_path = sink_path.display()
            );
            metadata.len()
        }
        Err(_) => 0,
    };

    // Reqwest setup
    let mut headers = HeaderMap::new();
    if offset > 0 {
        let header_val =
            HeaderValue::from_str(&format!("bytes={offset}-")).expect("construct range header");
        headers.insert(reqwest::header::RANGE, header_val);
    }
    let res = client.get(url).headers(headers).send().await?;
    res.error_for_status_ref()?;

    // The server may ignore the range and send the whole file, in which case it
    // has to replace what we already have
    let resuming = res.status() == StatusCode::PARTIAL_CONTENT;

    // download chunks
    let mut file = File::options()
        .write(true)
        .append(resuming)
        .truncate(!resuming)
        .create(true)
        .open(&sink_path)?;
    let mut downloaded: u64 = if resuming { offset } else { 0 };
    let mut stream = res.bytes_stream();

    while let Some(chunk_state) = stream.next().await {
        let chunk = chunk_state.map_err(|err| {
            log::error!("chunk error for url {url} at byte {downloaded} of {total_size}: {err}");
            err
        })?;
        file.write_all(&chunk)?;
        downloaded += chunk.len() as u64;
        // pb.set_position(downloaded);
    }
    if downloaded != total_size {
        anyhow::bail!("expected {total_size} bytes from {url}, but have {downloaded}");
    }

    // pb.finish_with_message(format!(
    //     "fetched {} to {}",
    //     url,
    //     sink_path.clone().display()
    // ));
    log::info!("fetched {} to {}", url, sink_path.clone().display());
    Ok(())
}

#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DumpStatus {
    pub jobs: Jobs,
    pub version: String,
    #[serde(skip_deserializing)]
    pub dump_date: String,
}

#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DumpIndex {
    pub wikis: DumpWikis,
}

#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DumpWikis {
    pub enwiki: DumpStatus,
}

#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Jobs {
    #[serde(rename = "redirecttable")]
    pub redirect_table: JobStatus,
    #[serde(rename = "pagetable")]
    pub page_table: JobStatus,
    #[serde(rename = "pagepropstable")]
    pub pageprops_table: JobStatus,
    #[serde(rename = "pagelinkstable")]
    pub pagelinks_table: JobStatus,
    #[serde(rename = "linktargettable")]
    pub linktarget_table: JobStatus,
}

impl Jobs {
    pub fn done(&self) -> bool {
        self.all().iter().all(|job| job.done())
    }

    /// The dumps appear not to have a canonical "this dump is for this date" field. Instead, there are a couple of sources
    /// of truth for dump date:
    /// 1. The "updated" field in the job status objects - this is the date the job was last updated. It is unknown whether this ever changes
    ///    once that particular job reaches the "done" state for a particular date mentioned in #2.
    /// 2. The second part of the URL - this is, for example, "20240601" in "/enwiki/20240601/enwiki-20240601-redirect.sql.gz".
    ///    We are going to use the second method, as it appears to be the date that the dump was started.
    ///    Generally it looks like those are either the first of the month, or the 20th, but there's no guarantee of that.
    pub fn dump_date(&self) -> Option<String> {
        let updated_dates = self
            .all()
            .iter()
            .map(|f| {
                NaiveDate::parse_from_str(&f.updated, "%Y-%m-%d %H:%M:%S")
                    .unwrap()
                    .format("%Y%m%d")
                    .to_string()
            })
            .unique()
            .collect_vec();
        if updated_dates.len() > 1 {
            log::warn!(
                "dump appears to contain data from multiple dates: {:?}",
                updated_dates
            );
        }

        let file_urls = self
            .all()
            .iter()
            .flat_map(|f| f.files.values().map(|x| x.url.clone()))
            .collect_vec();
        // "enwiki-20240601-redirect.sql.gz": {
        //     "size": 167307929,
        //     "url": "/enwiki/20240601/enwiki-20240601-redirect.sql.gz",
        //     "md5": "394075f6eb3ff05fbab7f6ffd9aa5128",
        //     "sha1": "41daa467c6c2e00515579035580d271f37f5e622"
        //   }
        let dump_date_strs = file_urls
            .iter()
            .map(|url| {
                url.split('/')
                    .nth(2)
                    .expect("extract date from url")
                    .to_string()
            })
            .unique()
            .collect_vec();
        match dump_date_strs.len() {
            0 => None,
            1 => Some(dump_date_strs[0].clone()),
            _ => {
                log::error!(
                    "dump appears to contain data from multiple dates: {:?}",
                    updated_dates
                );
                None
            }
        }
    }

    pub fn all(&self) -> Vec<&JobStatus> {
        vec![
            &self.redirect_table,
            &self.page_table,
            &self.pageprops_table,
            &self.pagelinks_table,
            &self.linktarget_table,
        ]
    }
}

#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobStatus {
    pub status: String,
    pub updated: String,
    pub files: HashMap<String, DumpFileInfo>,
}

impl JobStatus {
    pub fn done(&self) -> bool {
        self.status == "done"
    }
}

#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DumpFileInfo {
    pub size: i64,
    pub url: String,
    pub md5: String,
    pub sha1: String,
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    use super::*;

    const NAME: &str = "dump.gz";

    /// Downloads a file of `total_size` bytes from a server that gives a fixed
    /// response, starting with `existing` already on disk. Returns the result,
    /// the request the server received, and what is on disk afterwards.
    async fn download(
        test: &str,
        existing: Option<&str>,
        total_size: i64,
        status: &str,
        body: &str,
    ) -> (Result<(), anyhow::Error>, String, String) {
        let dir: PathBuf =
            std::env::temp_dir().join(format!("wikiwalk-fetch-{test}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        if let Some(existing) = existing {
            std::fs::write(dir.join(NAME), existing).unwrap();
        }

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/{NAME}", listener.local_addr().unwrap());
        let response = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                request.push(socket.read_u8().await.unwrap());
            }
            socket.write_all(response.as_bytes()).await.unwrap();
            String::from_utf8(request).unwrap().to_lowercase()
        });

        let info = DumpFileInfo {
            size: total_size,
            ..Default::default()
        };
        let client = create_http_client();
        let result = fetch_file(&client, &url, &dir, &NAME.to_owned(), &info).await;
        let request = server.await.unwrap();
        let contents = std::fs::read_to_string(dir.join(NAME)).unwrap_or_default();
        std::fs::remove_dir_all(&dir).unwrap();
        (result, request, contents)
    }

    #[tokio::test]
    async fn identifies_itself() {
        let (result, request, contents) = download("new", None, 6, "200 OK", "abcdef").await;
        result.unwrap();
        assert!(request.contains("user-agent: wikiwalk"), "{request}");
        assert!(!request.contains("range:"), "{request}");
        assert_eq!(contents, "abcdef");
    }

    #[tokio::test]
    async fn resumes_partial_download() {
        let (result, request, contents) =
            download("resume", Some("abc"), 6, "206 Partial Content", "def").await;
        result.unwrap();
        assert!(request.contains("range: bytes=3-"), "{request}");
        assert_eq!(contents, "abcdef");
    }

    #[tokio::test]
    async fn starts_over_when_server_ignores_range() {
        let (result, _, contents) = download("ignored", Some("abc"), 6, "200 OK", "abcdef").await;
        result.unwrap();
        assert_eq!(contents, "abcdef");
    }

    #[tokio::test]
    async fn replaces_oversized_file() {
        let (result, request, contents) =
            download("oversized", Some("abcabcdef"), 6, "200 OK", "abcdef").await;
        result.unwrap();
        assert!(!request.contains("range:"), "{request}");
        assert_eq!(contents, "abcdef");
    }

    #[tokio::test]
    async fn rejects_incomplete_download() {
        let (result, _, _) = download("short", None, 6, "200 OK", "abc").await;
        assert!(result.is_err());
    }
}
