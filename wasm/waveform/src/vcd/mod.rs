//! Reads VCD files (IEEE 1364) in one pass. The changes stay in memory, so loading a signal does
//! not read the file again.

mod body;
mod declarations;
mod ids;
mod input;

use crate::hierarchy::{Overview, Signal, Timescale};
use crate::host::HostFile;
use crate::parts;
use crate::store::Store;

use body::Body;
use input::Input;

pub struct VcdReader {
    store: Store,
}

impl VcdReader {
    pub fn open(file: HostFile) -> Result<(Overview, Self), String> {
        let mut input = Input::new(file)?;
        let read = |input: &mut Input| {
            let (declared, ids) = declarations::read(input)?;
            let store = Body::new(ids)?.read(input)?;
            Ok((declared, store))
        };
        let (declared, store) = read(&mut input).map_err(|failure| input.describe(failure))?;
        let overview = Overview {
            hierarchy: declared.hierarchy,
            is_timescale_assumed: declared.timescale.is_none(),
            timescale: declared.timescale.unwrap_or(Timescale { factor: 1, exponent: -9 }),
            end_time: store.last_time().unwrap_or(0),
        };
        Ok((overview, Self { store }))
    }

    pub fn load(&mut self, signals: &[(u32, &Signal)]) -> Result<(), String> {
        signals.iter().try_for_each(|&(id, signal)| parts::send(&self.store, id, signal))
    }
}
