use vergen_gitcl::{Emitter, GitclBuilder};

fn main() {
    let git = GitclBuilder::default()
        .commit_timestamp(true)
        .sha(true)
        .build()
        .expect("configure git version info");
    Emitter::default()
        .fail_on_error()
        .add_instructions(&git)
        .and_then(|emitter| emitter.emit())
        .expect("read version info from git");
}
