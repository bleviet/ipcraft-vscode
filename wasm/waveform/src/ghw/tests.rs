use super::*;
use crate::host::{take_results, with_file, SentSignal};

/// Writes a file as GHDL does.
struct Writer {
    bytes: Vec<u8>,
    is_big_endian: bool,
}

impl Writer {
    fn new(is_big_endian: bool, strings: &[&str]) -> Self {
        let mut writer = Self { bytes: b"GHDLwave\n\x10\0\x01".to_vec(), is_big_endian };
        writer.bytes.extend([1 + is_big_endian as u8, 4, 1, 0]);
        let total: usize = strings.iter().map(|text| text.len()).sum();
        writer.section(b"STR\0", &[0, strings.len() as i32, total as i32]);
        for (index, text) in strings.iter().enumerate() {
            let next = strings.get(index + 1).copied().unwrap_or("");
            let shared = |(text, next): (&str, &str)| {
                text.bytes().zip(next.bytes()).take_while(|(a, b)| a == b).count()
            };
            let before = if index == 0 { 0 } else { shared((strings[index - 1], text)) };
            writer.bytes.extend(&text.as_bytes()[before..]);
            let mut rest = shared((text, next));
            while rest > 31 {
                writer.bytes.push(128 | rest as u8 & 31);
                rest >>= 5;
            }
            writer.bytes.push(rest as u8);
        }
        writer.bytes.extend(b"EOS\0");
        writer
    }

    fn fixed<const N: usize>(&mut self, mut bytes: [u8; N]) {
        if self.is_big_endian {
            bytes.reverse();
        }
        self.bytes.extend(bytes);
    }

    fn section(&mut self, name: &[u8; 4], numbers: &[i32]) {
        self.bytes.extend(name);
        for number in numbers {
            self.fixed(number.to_le_bytes());
        }
    }

    fn types(&mut self, count: i32, types: &[u8]) {
        self.section(b"TYP\0", &[0, count]);
        self.bytes.extend(types);
        self.bytes.push(0);
    }

    fn hierarchy(&mut self, signals: i32, entries: &[u8]) {
        self.section(b"HIE\0", &[0, 1, 1, signals]);
        self.bytes.extend(entries);
        self.bytes.extend(b"\0EOH\0");
    }

    fn time(&mut self, name: &[u8; 4], time: i64) {
        self.section(name, if name == b"SNP\0" { &[0] } else { &[] });
        self.fixed(time.to_le_bytes());
    }
}

fn open(content: &[u8]) -> Result<(String, Vec<SentSignal>, u64), String> {
    let (overview, mut reader) = GhwReader::open(with_file(content))?;
    let end_time = overview.end_time;
    let (json, signals) = overview.describe();
    let requested: Vec<_> = (0..).zip(&signals).collect();
    reader.load(&requested)?;
    Ok((String::from_utf8(json).unwrap(), take_results(), end_time))
}

const STRINGS: [&str; 6] = ["'0'", "'1'", "b", "r", "t", "v"];
/// 1: bit, 2: integer, 3: array of bit, 4: `3 downto 0`, 5: real, 6: `1 downto 0`.
const TYPES: [u8; 26] =
    [22, 3, 2, 1, 2, 25, 0, 31, 0, 1, 1, 2, 35, 0, 3, 153, 3, 0, 27, 0, 35, 0, 3, 153, 1, 0];

/// Two bits and then the vector that they belong to, a part of it, and a real.
fn small_file(is_big_endian: bool) -> Vec<u8> {
    let mut file = Writer::new(is_big_endian, &STRINGS);
    file.types(6, &TYPES);
    let entries = [
        &[6, 5][..],
        &[16, 3, 1, 1],
        &[16, 6, 4, 2, 3, 1, 4],
        &[17, 3, 6, 1, 4],
        &[13, 5],
        &[16, 4, 5, 5, 15],
    ];
    file.hierarchy(5, &entries.concat());
    file.time(b"SNP\0", 5);
    file.bytes.extend([0, 1, 0, 0]);
    file.fixed(0.5f64.to_le_bytes());
    file.bytes.extend(b"ESN\0");
    file.time(b"CYC\0", 5);
    // At 5 nothing changes; at 7 the signals 1 and 5; at 1007 signal 4.
    file.bytes.extend([0, 2, 1, 1, 4]);
    file.fixed((-2.5f64).to_le_bytes());
    file.bytes.extend([0, 0xe8, 7, 4, 1, 0, 0x7f]);
    file.bytes.extend(b"ECY\0DIR\0");
    file.bytes
}

#[test]
fn reads_vectors_with_scattered_numbers_in_both_byte_orders() {
    let (json, signals, end_time) = open(&small_file(false)).unwrap();
    assert_eq!(end_time, 1007);
    assert!(json.contains(r#"{"name":"v","scope":0,"signalId":1,"width":4,"range":"[3:0]"}"#));
    let values: Vec<_> = signals.iter().map(|signal| signal.values.clone()).collect();
    assert_eq!(signals[1].times, [5.0, 7.0, 1007.0]);
    // Signals 2, 3, 1, 4 from the left; the part has 1 and 4.
    assert_eq!(values[..3], [vec![0, 1], vec![8, 10, 11], vec![0, 2, 3]]);
    assert_eq!(values[3], [0.5f64.to_le_bytes(), (-2.5f64).to_le_bytes()].concat());
    assert_eq!(open(&small_file(true)), Ok((json, signals, end_time)));
}

#[test]
fn reads_a_file_up_to_the_last_whole_step() {
    let file = small_file(false);
    let snapshot = file.windows(4).position(|at| at == b"ESN\0").unwrap();
    for length in 16..file.len() {
        let result = open(&file[..length]);
        if length < snapshot {
            assert!(result.unwrap_err().contains("ends before the first values"), "{length}");
            continue;
        }
        // Up to the first step there are 16 bytes. Then come step 5 (1 byte), the distance (1),
        // step 7 (12), the distance (2) and step 1007 (3).
        let steps = length.saturating_sub(snapshot + 16);
        let expected = if steps < 14 { 5 } else if steps < 19 { 7 } else { 1007 };
        let (_, signals, end_time) = result.unwrap();
        assert_eq!(end_time, expected, "{length}");
        assert_eq!(signals[1].times.last(), Some(&(expected as f64)), "{length}");
    }
}

#[test]
fn reads_a_file_without_cycles() {
    let file = small_file(false);
    let end = file.windows(4).position(|at| at == b"CYC\0").unwrap();
    let (_, signals, end_time) = open(&[&file[..end], b"DIR\0"].concat()).unwrap();
    assert_eq!(end_time, 5);
    assert_eq!((&signals[1].times, &signals[1].values), (&vec![5.0], &vec![8]));
    let message = open(&[&file[..end], b"ECY\0"].concat()).unwrap_err();
    assert!(message.contains("the section CYC should be here"), "{message}");
}

#[test]
fn reads_strings_that_share_their_start() {
    let long = "x".repeat(70);
    let strings = [&*long, &format!("{long}a"), &format!("{}b", &long[..33]), "y"];
    let mut file = Writer::new(false, &strings);
    file.types(0, &[]);
    file.hierarchy(0, &[7, 2, 7, 3, 7, 4]);
    file.time(b"SNP\0", 0);
    let (json, ..) = open(&file.bytes).unwrap();
    for name in &strings[1..] {
        assert!(json.contains(&format!("{{\"name\":\"{name}\"")), "{name}");
    }
}

/// The message for a file with these types and one signal of the last type.
fn failure(count: u8, types: &[u8]) -> String {
    let mut file = Writer::new(false, &STRINGS);
    file.types(count.into(), types);
    file.hierarchy(1, &[&[16, 6, count][..], &[1; 40]].concat());
    open(&file.bytes).unwrap_err()
}

#[test]
fn names_what_it_cannot_read() {
    let message = failure(1, &[33, 5, 1]);
    assert!(message.contains("the VHDL type \"t\"") && message.contains("(33)"), "{message}");
    assert!(failure(3, &TYPES[..12]).contains("signal \"v\" has a type without bounds"));
}

/// Reads a file with the bits 1 to 20 as `b`, the port `v`, and bit 21 as `t`. `port` is what
/// comes after the name of the port.
fn open_with_port(count: i32, types: &[u8], port: &[u8]) -> (String, Vec<SentSignal>) {
    let mut file = Writer::new(false, &STRINGS);
    file.types(count, types);
    let numbers: Vec<u8> = (1..=20).collect();
    let entries = [&[16, 3, 7], &numbers[..], &[17, 6], port, &[16, 5, 1, 21]];
    file.hierarchy(21, &entries.concat());
    file.time(b"SNP\0", 0);
    file.bytes.extend([0, 1, 1].iter().cycle().take(21));
    let (json, signals, _) = open(&file.bytes).unwrap();
    assert!(json.contains(r#""name":"b""#) && json.contains(r#""name":"t""#), "{json}");
    (json, signals)
}

#[test]
fn reads_ports_with_numbers_that_repeat() {
    let types = [&TYPES[..], &[35, 0, 3, 153, 19, 0]].concat();
    // The second ones look like an instance with the name 5 at first.
    for numbers in [[2, 3, 1, 2], [6, 5, 9, 6]] {
        let (json, signals) = open_with_port(7, &types, &[&[4][..], &numbers].concat());
        assert!(json.contains(r#""name":"v""#), "{numbers:?}");
        let bits = numbers.iter().fold(0, |bits, number| bits << 1 | (number % 3 != 1) as u8);
        assert_eq!(signals[1].values, [bits], "{numbers:?}");
    }
}

#[test]
fn leaves_out_ports_that_ghdl_writes_wrong() {
    // 7: `19 downto 0`, 8: `0 downto 1`.
    let types = [&TYPES[..], &[35, 0, 3, 153, 19, 0], &[35, 0, 3, 153, 0, 1]].concat();
    // 9 to 48 are records with two fields of the type before.
    let nested = |first: u8| {
        let fields = [first].into_iter().chain(9..48);
        [types.clone(), fields.flat_map(|field| [32, 0, 2, 3, field, 4, field]).collect()].concat()
    };
    let port_cases = [
        ("no numbers", 8, types.clone(), &[6][..]),
        ("the number of a bit for an integer", 8, types.clone(), &[2, 1]),
        ("too many scalars", 48, nested(7), &[48]),
        ("too many empty arrays", 48, nested(8), &[48]),
    ];
    for (what, count, types, port) in port_cases {
        let (json, signals) = open_with_port(count, &types, port);
        assert!(!json.contains(r#""name":"v""#), "{what}: {json}");
        assert_eq!(signals.len(), 2, "{what}");
    }
}

#[test]
fn rejects_types_that_are_nested_too_deeply() {
    let deep: Vec<u8> = (1..100).flat_map(|field| [32, 0, 1, 3, field]).collect();
    assert!(failure(100, &[&TYPES[..5], &deep].concat()).contains("nested too deeply"));
}

#[test]
fn takes_bounds_through_subtypes() {
    let types = [
        &TYPES[..12],
        &[37, 0, 3],                         // 4: another name of the array of bit
        &[32, 5, 1, 4, 4],                   // 5: record with it as field `r`
        &[39, 0, 5],                         // 6: another name of the record
        &[38, 0, 6, 25, 0, 1],               // 7: `r` is `0 to 1`
        &[31, 0, 6, 1, 2],                   // 8: array of the record
        &[35, 0, 8, 25, 0x7f, 0, 153, 1, 0], // 9: `-1 to 0`, and `r` is `1 downto 0`
        &[38, 0, 7],                         // 10: another name of 7
    ];
    let mut file = Writer::new(false, &STRINGS);
    file.types(10, &types.concat());
    file.hierarchy(6, &[16, 3, 10, 1, 2, 16, 6, 9, 3, 4, 5, 6]);
    file.time(b"SNP\0", 0);
    file.bytes.extend([0, 1, 1, 0, 1, 1]);
    let (json, signals, _) = open(&file.bytes).unwrap();
    let scopes = concat!(
        r#"[{"name":"b","parent":-1},{"name":"v","parent":-1},"#,
        r#"{"name":"[-1]","parent":1},{"name":"[0]","parent":1}]"#,
    );
    assert!(json.contains(scopes), "{json}");
    assert!(json.contains(r#"{"name":"r","scope":0,"signalId":0,"width":2,"range":"[0:1]"}"#));
    assert!(json.contains(r#"{"name":"r","scope":3,"signalId":2,"width":2,"range":"[1:0]"}"#));
    let values: Vec<_> = signals.iter().map(|signal| signal.values[0]).collect();
    assert_eq!(values, [1, 2, 3]);
}
