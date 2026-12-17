use memmap2::Mmap;

use crate::errors::WikiwalkError;

pub struct EdgeDB {
    vertex_al: Mmap,
    vertex_al_ix: Mmap,
}

impl EdgeDB {
    pub fn new(vertex_al: Mmap, vertex_al_ix: Mmap) -> EdgeDB {
        EdgeDB {
            vertex_al,
            vertex_al_ix,
        }
    }

    /// Reads the links to and from a page. A page that is not in the database,
    /// such as one created after the dump was taken, has none.
    pub fn read_edges(&self, vertex_id: u32) -> AdjacencyList {
        const ENTRY_SIZE: usize = size_of::<u64>();
        let index_offset = vertex_id as usize * ENTRY_SIZE;
        let Some(entry) = self
            .vertex_al_ix
            .get(index_offset..index_offset + ENTRY_SIZE)
        else {
            return AdjacencyList::default();
        };
        let offset = u64::from_le_bytes(entry.try_into().unwrap()) as usize;
        AdjacencyList::read(&self.vertex_al[offset..])
    }

    pub fn check_db(&mut self) -> Result<(), WikiwalkError> {
        println!("checking index file");
        self.check_sizes()?;
        self.check_ix()?;
        println!("done");
        Ok(())
    }

    pub fn check_sizes(&self) -> Result<(), WikiwalkError> {
        let al_size = self.vertex_al.len();
        let al_ix_size = self.vertex_al_ix.len();
        if al_size == 0 {
            return Err(WikiwalkError::DatabaseError(
                "check_sizes: vertex_al size is 0".to_owned(),
            ));
        }
        if al_ix_size == 0 {
            return Err(WikiwalkError::DatabaseError(
                "check_sizes: vertex_al_ix size is 0".to_owned(),
            ));
        }
        if !al_size.is_multiple_of(4) {
            return Err(WikiwalkError::DatabaseError(
                "check_sizes: vertex_al size is not a multiple of 4".to_owned(),
            ));
        }
        if !al_ix_size.is_multiple_of(8) {
            return Err(WikiwalkError::DatabaseError(
                "check_sizes: vertex_al_ix size is not a multiple of 8".to_owned(),
            ));
        }
        Ok(())
    }

    fn check_ix(&mut self) -> Result<(), WikiwalkError> {
        // read index file and ensure that all 64-bit entries
        // point to within range
        let max_sz: u64 = (self.vertex_al.len() - 4) as u64;
        let mut buf: [u8; 8] = [0; 8];
        let mut position: usize = 0;
        while position <= (self.vertex_al_ix.len() - 8) {
            buf.copy_from_slice(&self.vertex_al_ix[position..position + 8]);
            let value: u64 = u64::from_le_bytes(buf);
            if value > max_sz {
                let msg = format!(
                  "check_ix: at index file: {position}, got pointer to {value} in AL file (maximum: {max_sz})"
              );
                return Err(WikiwalkError::DatabaseError(msg));
            }
            position += 8;
        }
        Ok(())
    }
}

#[derive(Debug, Default)]
pub struct AdjacencyList {
    pub outgoing: Vec<u32>,
    pub incoming: Vec<u32>,
}

impl AdjacencyList {
    pub fn read(data: &[u8]) -> AdjacencyList {
        let mut outgoing: Vec<u32> = Vec::new();
        let mut incoming: Vec<u32> = Vec::new();
        let mut i = 0_usize;
        let mut val: u32 = u32::from_le_bytes(data[..4].try_into().unwrap());
        if val != 0xCAFECAFE {
            panic!("corrupt database; expected 0xCAFECAFE");
        }
        loop {
            i += 4;
            val = u32::from_le_bytes(data[i..i + 4].try_into().unwrap());
            if val == 0 {
                break;
            }
            outgoing.push(val);
        }
        loop {
            i += 4;
            val = u32::from_le_bytes(data[i..i + 4].try_into().unwrap());
            if val == 0 {
                break;
            }
            incoming.push(val);
        }
        AdjacencyList { outgoing, incoming }
    }

    pub fn is_empty(&self) -> bool {
        self.incoming.is_empty() && self.outgoing.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use memmap2::{Mmap, MmapMut};

    use super::EdgeDB;
    use crate::bfs::breadth_first_search;

    fn mmap(data: &[u8]) -> Mmap {
        let mut map = MmapMut::map_anon(data.len()).unwrap();
        map.copy_from_slice(data);
        map.make_read_only().unwrap()
    }

    /// A database of pages 0 to 3, linked 1 -> 2 -> 3
    fn edge_db() -> EdgeDB {
        let lists: [(&[u32], &[u32]); 4] = [(&[], &[]), (&[2], &[]), (&[3], &[1]), (&[], &[2])];
        let mut al: Vec<u8> = Vec::new();
        let mut ix: Vec<u8> = Vec::new();
        for (outgoing, incoming) in lists {
            ix.extend((al.len() as u64).to_le_bytes());
            let words = [&[0xCAFECAFE], outgoing, &[0], incoming, &[0]].concat();
            al.extend(words.into_iter().flat_map(u32::to_le_bytes));
        }
        EdgeDB::new(mmap(&al), mmap(&ix))
    }

    #[test]
    fn reads_edges_of_known_pages() {
        let edges = edge_db().read_edges(2);
        assert_eq!(edges.outgoing, [3]);
        assert_eq!(edges.incoming, [1]);
        // The last page in the index
        assert_eq!(edge_db().read_edges(3).incoming, [2]);
    }

    #[test]
    fn pages_past_the_end_of_the_index_have_no_edges() {
        // 1 << 29 is where the offset no longer fits in 32 bits, and would wrap
        // around to the start of the index
        for id in [4, 1 << 29, (1 << 29) + 2, u32::MAX] {
            assert!(edge_db().read_edges(id).is_empty(), "page {id}");
        }
    }

    #[test]
    fn searches_involving_unknown_pages_find_no_paths() {
        let db = edge_db();
        assert_eq!(breadth_first_search(1, 3, &db), [[1, 2, 3]]);
        assert!(breadth_first_search(1, 99, &db).is_empty());
        assert!(breadth_first_search(99, 1, &db).is_empty());
        assert!(breadth_first_search(98, 99, &db).is_empty());
    }
}
