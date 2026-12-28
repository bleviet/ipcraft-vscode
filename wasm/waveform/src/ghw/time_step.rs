//! The length of a time step, from the units of the type `time`.

/// The units of `time` in the package `standard`, in fs.
const UNITS: [(&[u8], i64); 8] = [
    (b"fs", 1),
    (b"ps", 1_000),
    (b"ns", 1_000_000),
    (b"us", 1_000_000_000),
    (b"ms", 1_000_000_000_000),
    (b"sec", 1_000_000_000_000_000),
    (b"min", 60_000_000_000_000_000),
    (b"hr", 3_600_000_000_000_000_000),
];

/// The step as a power of ten in seconds. `units` are those of the physical type `name`, with their
/// values in the file: time steps, rounded down.
///
/// `None` for any other type. A design can have its own type `time`, whose units say nothing about
/// the steps; one with some of the units is known from those that are missing. A complete copy of the
/// standard type cannot be told apart from it, and counts as 1 fs.
pub fn exponent(name: &[u8], units: &[(&[u8], i64)]) -> Option<i32> {
    if name != b"time" || !units.iter().map(|unit| unit.0).eq(UNITS.map(|unit| unit.0)) {
        return None;
    }
    [-15, -12, -9, -6, -3].into_iter().find(|exponent| {
        let step = 10i64.pow((exponent + 15) as u32);
        units.iter().zip(UNITS).all(|(unit, (_, length))| unit.1 == length / step)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_step() {
        let units = |step| UNITS.map(|(name, length)| (name, length / step));
        assert_eq!(exponent(b"time", &units(1)), Some(-15));
        assert_eq!(exponent(b"time", &units(1_000)), Some(-12));
        assert_eq!(exponent(b"time", &units(1_000_000)), Some(-9));
        assert_eq!(exponent(b"time", &units(1_000_000_000)), Some(-6));
        assert_eq!(exponent(b"time", &units(7)), None);
        assert_eq!(exponent(b"span", &units(1)), None);
        assert_eq!(exponent(b"time", &units(1)[..3]), None);
        assert_eq!(exponent(b"time", &[(b"tick", 1), (b"tock", 5)]), None);
    }
}
