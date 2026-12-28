//! The scopes, variables and enumerations of a file, and the JSON that describes them.
//!
//! A reader feeds `Hierarchy` in file order. The JSON has the variables of the root first, then
//! the scopes depth first; the variables of a scope precede its child scopes.
//!
//! This is one module of more than 400 lines because the JSON is written straight from the linked
//! lists that the reader has fed, without a public form of them in between.

use std::collections::{HashMap, VecDeque};
use std::rc::Rc;

use crate::json;

/// What the values of a signal are.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Shape {
    /// A vector of this many bits. One without bits has no values, so it is shown as an event.
    Bits(u32),
    Real,
    String,
    Event,
}

/// Where the values of a signal come from: signals as the file stores them, by their number. The
/// reader numbers them, from 0 and without large gaps.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Parts {
    /// All of one stored signal.
    One(u32),
    /// `count` stored signals of one bit with consecutive numbers; `first` is the leftmost bit.
    Run { first: u32, count: u32 },
    /// Any stored vectors, the leftmost first: from joining vectors, and for GHW vectors whose
    /// bits do not have consecutive numbers.
    List(Rc<[Part]>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Part {
    pub signal: u32,
    /// Bits.
    pub width: u32,
}

/// A signal of the contract; its id is the index in the list of `Overview::describe`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Signal {
    pub shape: Shape,
    pub parts: Parts,
}

#[derive(Clone, Copy, Debug)]
pub struct EnumId(u32);

/// A variable for `Hierarchy::add_var`.
pub struct Var<'a> {
    /// Without the bit range.
    pub name: &'a [u8],
    pub shape: Shape,
    pub parts: Parts,
    /// The declared range, left bound first.
    pub range: Option<(i64, i64)>,
    pub enum_id: Option<EnumId>,
}

/// Seconds per time step: `factor * 10^exponent`.
pub struct Timescale {
    pub factor: u32,
    pub exponent: i32,
}

/// What a reader knows of a file after opening it.
pub struct Overview {
    pub hierarchy: Hierarchy,
    pub timescale: Timescale,
    /// The file does not say its time scale; this is the usual one of the format.
    pub is_timescale_assumed: bool,
    /// Time of the last recorded change.
    pub end_time: u64,
}

const ROOT: usize = 0;
const NONE: u32 = u32::MAX;

/// Position in `Hierarchy::names`.
#[derive(Clone, Copy)]
struct Name {
    start: u32,
    length: u32,
}

/// Lists of variables and children are linked by index, `NONE` at the end.
struct Scope {
    name: Name,
    first_var: u32,
    last_var: u32,
    first_child: u32,
    last_child: u32,
    next_sibling: u32,
    /// The last declaration in the scope was a variable, not a new child scope.
    ends_with_var: bool,
}

#[derive(Clone, Copy)]
enum VarParts {
    One(u32),
    Run { first: u32, count: u32 },
    /// Index into `Hierarchy::joined`.
    Joined(u32),
}

struct VarEntry {
    name: Name,
    shape: Shape,
    parts: VarParts,
    /// Meaningless without `has_range`; not an `Option` because that takes 8 bytes more.
    range: (i64, i64),
    has_range: bool,
    enum_id: u32,
    next: u32,
}

pub struct Hierarchy {
    /// All names, one after the other.
    names: Vec<u8>,
    /// The root comes first and has no name.
    scopes: Vec<Scope>,
    /// By parent and name.
    scope_ids: HashMap<(u32, Box<[u8]>), u32>,
    open: Vec<u32>,
    vars: Vec<VarEntry>,
    join_vectors: bool,
    joined: Vec<VecDeque<Part>>,
    /// By their JSON.
    enum_ids: HashMap<Vec<u8>, u32>,
}

impl Hierarchy {
    /// `join_vectors`: the format may declare a vector in pieces, usually bit by bit. Consecutive
    /// variables of a scope with the same name become one when their ranges (left bound not less
    /// than the right one) are neighbors. A new child scope between them keeps them apart.
    /// Variables outside any scope are never joined.
    pub fn new(join_vectors: bool) -> Self {
        let mut hierarchy = Self {
            names: Vec::new(),
            scopes: Vec::new(),
            scope_ids: HashMap::new(),
            open: vec![ROOT as u32],
            vars: Vec::new(),
            join_vectors,
            joined: Vec::new(),
            enum_ids: HashMap::new(),
        };
        hierarchy.add_scope(b"");
        hierarchy
    }

    /// Opens a scope in the current one. A scope that is there already is opened again: what
    /// follows is added to it, and it keeps its place.
    pub fn open_scope(&mut self, name: &[u8]) {
        let parent = self.current();
        let last_child = self.scopes[parent].last_child;
        if last_child != NONE && self.name(self.scopes[last_child as usize].name) == name {
            self.open.push(last_child);
            return;
        }
        let next = self.scopes.len() as u32;
        let id = *self.scope_ids.entry((parent as u32, name.into())).or_insert(next);
        self.open.push(id);
        if id != next {
            return;
        }
        self.add_scope(name);
        let scope = &mut self.scopes[parent];
        scope.last_child = id;
        scope.ends_with_var = false;
        if last_child == NONE {
            scope.first_child = id;
        } else {
            self.scopes[last_child as usize].next_sibling = id;
        }
    }

    /// Returns false when no scope is open.
    #[must_use]
    pub fn close_scope(&mut self) -> bool {
        let is_open = self.open.len() > 1;
        if is_open {
            self.open.pop();
        }
        is_open
    }

    /// `labels`: bits as the values of the variables have them, and their literal. Equal
    /// enumerations get the same id; those without a variable are left out of the JSON.
    pub fn add_enum<'a>(
        &mut self,
        name: &[u8],
        labels: impl IntoIterator<Item = (&'a [u8], &'a [u8])>,
    ) -> EnumId {
        let mut text = b"{\"labels\":{".to_vec();
        for (index, (bits, literal)) in labels.into_iter().enumerate() {
            separate(&mut text, index);
            json::push_string(&mut text, bits);
            text.push(b':');
            json::push_string(&mut text, literal);
        }
        text.extend(b"},\"name\":");
        json::push_string(&mut text, name);
        text.push(b'}');
        let next = self.enum_ids.len() as u32;
        EnumId(*self.enum_ids.entry(text).or_insert(next))
    }

    /// Adds a variable to the current scope.
    pub fn add_var(&mut self, var: Var) {
        if self.join_vectors && self.join(&var) {
            return;
        }
        let entry = VarEntry {
            name: self.add_name(var.name),
            shape: if var.shape == Shape::Bits(0) { Shape::Event } else { var.shape },
            parts: match var.parts {
                Parts::One(signal) => VarParts::One(signal),
                Parts::Run { first, count } => VarParts::Run { first, count },
                Parts::List(parts) => {
                    self.joined.push(parts.iter().copied().collect());
                    VarParts::Joined(self.joined.len() as u32 - 1)
                }
            },
            range: var.range.unwrap_or_default(),
            has_range: var.range.is_some(),
            enum_id: var.enum_id.map_or(NONE, |id| id.0),
            next: NONE,
        };
        let id = self.vars.len() as u32;
        self.vars.push(entry);
        let scope = self.current();
        let scope = &mut self.scopes[scope];
        let last = std::mem::replace(&mut scope.last_var, id);
        scope.ends_with_var = true;
        if last == NONE {
            scope.first_var = id;
        } else {
            self.vars[last as usize].next = id;
        }
    }

    /// Adds the variable to the one before it, if both are pieces of the same vector.
    fn join(&mut self, var: &Var) -> bool {
        let scope = self.current();
        if scope == ROOT || !self.scopes[scope].ends_with_var {
            return false;
        }
        let index = self.scopes[scope].last_var as usize;
        let last = &self.vars[index];
        let (Shape::Bits(last_width), Shape::Bits(width)) = (last.shape, var.shape) else {
            return false;
        };
        let (Some((msb, lsb)), &Parts::One(signal)) = (var.range, &var.parts) else {
            return false;
        };
        let (last_msb, last_lsb) = last.range;
        let is_below = last_lsb.checked_sub(1) == Some(msb);
        let is_above = last_msb.checked_add(1) == Some(lsb);
        if !(is_below || is_above)
            || !last.has_range
            || !range_fits(last.range, last_width)
            || !range_fits((msb, lsb), width)
            || last_width.checked_add(width).is_none()
            || last.enum_id != NONE
            || var.enum_id.is_some()
            || self.name(last.name) != var.name
        {
            return false;
        }
        let list = match last.parts {
            VarParts::Joined(list) => list,
            VarParts::One(signal) => {
                self.joined.push(VecDeque::from([Part { signal, width: last_width }]));
                self.joined.len() as u32 - 1
            }
            VarParts::Run { .. } => return false,
        };
        let part = Part { signal, width };
        let last = &mut self.vars[index];
        if is_below {
            self.joined[list as usize].push_back(part);
            last.range.1 = lsb;
        } else {
            self.joined[list as usize].push_front(part);
            last.range.0 = msb;
        }
        last.shape = Shape::Bits(last_width + width);
        last.parts = VarParts::Joined(list);
        true
    }

    fn current(&self) -> usize {
        self.open[self.open.len() - 1] as usize
    }

    fn add_scope(&mut self, name: &[u8]) {
        let name = self.add_name(name);
        self.scopes.push(Scope {
            name,
            first_var: NONE,
            last_var: NONE,
            first_child: NONE,
            last_child: NONE,
            next_sibling: NONE,
            ends_with_var: false,
        });
    }

    fn add_name(&mut self, name: &[u8]) -> Name {
        let start = self.names.len() as u32;
        self.names.extend_from_slice(name);
        Name { start, length: name.len() as u32 }
    }

    fn name(&self, name: Name) -> &[u8] {
        &self.names[name.start as usize..][..name.length as usize]
    }

    /// The scopes depth first, each with the position of its parent in this list. The root is not
    /// in the list; its position is -1.
    fn ordered_scopes(&self) -> Vec<(u32, i64)> {
        let mut ordered = Vec::with_capacity(self.scopes.len());
        // Where to go on once the children of the scopes in `ordered` are done.
        let mut open = vec![(self.scopes[ROOT].first_child, -1)];
        while let Some((scope, parent)) = open.pop() {
            if scope == NONE {
                continue;
            }
            let position = ordered.len() as i64;
            ordered.push((scope, parent));
            open.push((self.scopes[scope as usize].next_sibling, parent));
            open.push((self.scopes[scope as usize].first_child, position));
        }
        ordered
    }

    fn signal_of(&mut self, var: usize) -> Signal {
        let VarEntry { shape, parts, .. } = self.vars[var];
        let parts = match parts {
            VarParts::One(signal) => Parts::One(signal),
            VarParts::Run { first, count } => Parts::Run { first, count },
            VarParts::Joined(list) => {
                Parts::List(std::mem::take(&mut self.joined[list as usize]).into_iter().collect())
            }
        };
        Signal { shape, parts }
    }
}

impl Overview {
    /// The JSON for `host::opened`, and the signals by their id. Variables with the same parts
    /// and the same shape share a signal.
    pub fn describe(self) -> (Vec<u8>, Vec<Signal>) {
        let mut hierarchy = self.hierarchy;
        // Not needed any more, and there is a second copy of the names in the JSON.
        hierarchy.scope_ids = HashMap::new();
        let scopes = hierarchy.ordered_scopes();
        let mut lists = Lists::default();
        // About what the fixed text and the numbers of an entry take.
        let size = hierarchy.names.len() + hierarchy.vars.len() * 72 + scopes.len() * 24;
        let mut out = Vec::with_capacity(size);
        let Timescale { factor, exponent } = self.timescale;
        out.extend(b"{\"timescale\":{\"exponent\":");
        json::push_number(&mut out, exponent.into());
        out.extend(b",\"factor\":");
        json::push_number(&mut out, factor.into());
        out.push(b'}');
        if self.is_timescale_assumed {
            out.extend(b",\"isTimescaleAssumed\":true");
        }
        out.extend(b",\"endTime\":");
        json::push_number(&mut out, self.end_time as i64);
        out.extend(b",\"hierarchy\":{\"scopes\":[");
        for (index, &(scope, parent)) in scopes.iter().enumerate() {
            separate(&mut out, index);
            out.extend(b"{\"name\":");
            json::push_string(&mut out, hierarchy.name(hierarchy.scopes[scope as usize].name));
            out.extend(b",\"parent\":");
            json::push_number(&mut out, parent);
            out.push(b'}');
        }
        out.extend(b"],\"vars\":[");
        let root = (ROOT as u32, -1);
        let positions = (0..).zip(&scopes).map(|(position, &(scope, _))| (scope, position));
        let mut count = 0;
        for (scope, position) in std::iter::once(root).chain(positions) {
            let mut var = hierarchy.scopes[scope as usize].first_var;
            while var != NONE {
                separate(&mut out, count);
                count += 1;
                lists.push_var(&mut out, &mut hierarchy, var as usize, position);
                var = hierarchy.vars[var as usize].next;
            }
        }
        out.extend(b"],\"enums\":[");
        let mut texts: Vec<_> = hierarchy.enum_ids.into_iter().collect();
        texts.sort_unstable_by_key(|&(_, id)| id);
        for (index, &id) in lists.enums.iter().enumerate() {
            separate(&mut out, index);
            out.extend_from_slice(&texts[id as usize].0);
        }
        out.extend(b"]}}");
        (out, lists.signals)
    }
}

/// The signals and enumerations in the order in which the variables of the JSON use them.
#[derive(Default)]
struct Lists {
    signals: Vec<Signal>,
    signal_ids: HashMap<Signal, u32>,
    enums: Vec<u32>,
    enum_ids: HashMap<u32, usize>,
}

impl Lists {
    fn push_var(&mut self, out: &mut Vec<u8>, hierarchy: &mut Hierarchy, var: usize, scope: i64) {
        let signal = hierarchy.signal_of(var);
        let VarEntry { name, shape, range: (msb, lsb), has_range, enum_id, .. } =
            hierarchy.vars[var];
        out.extend(b"{\"name\":");
        json::push_string(out, hierarchy.name(name));
        out.extend(b",\"scope\":");
        json::push_number(out, scope);
        out.extend(b",\"signalId\":");
        json::push_number(out, self.signal_id(signal).into());
        out.extend(b",\"width\":");
        json::push_number(out, if let Shape::Bits(width) = shape { width.into() } else { 0 });
        if has_range {
            out.extend(b",\"range\":\"[");
            json::push_number(out, msb);
            if msb != lsb {
                out.push(b':');
                json::push_number(out, lsb);
            }
            out.extend(b"]\"");
        }
        if enum_id != NONE {
            let next = self.enums.len();
            let id = *self.enum_ids.entry(enum_id).or_insert(next);
            if id == next {
                self.enums.push(enum_id);
            }
            out.extend(b",\"enumId\":");
            json::push_number(out, id as i64);
        }
        out.push(b'}');
    }

    fn signal_id(&mut self, signal: Signal) -> u32 {
        let next = self.signals.len() as u32;
        let id = *self.signal_ids.entry(signal.clone()).or_insert(next);
        if id == next {
            self.signals.push(signal);
        }
        id
    }
}

/// Whether a vector of `width` bits can have this range, its left bound not less than the right.
fn range_fits((msb, lsb): (i64, i64), width: u32) -> bool {
    msb >= lsb && msb.abs_diff(lsb).checked_add(1) == Some(width.into())
}

/// The comma before each entry of a JSON list but the first.
fn separate(out: &mut Vec<u8>, index: usize) {
    if index > 0 {
        out.push(b',');
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Runs a script: `>name` opens a scope, `<` closes it, `name[msb:lsb]` is a vector and
    /// `name` a bit, with the stored signals numbered in order or given after `=`. Returns the
    /// variables with their parts, and the scopes.
    fn describe(join_vectors: bool, script: &str) -> (Vec<String>, String) {
        let mut hierarchy = Hierarchy::new(join_vectors);
        let mut stored = 0;
        for word in script.split_whitespace() {
            if let Some(name) = word.strip_prefix('>') {
                hierarchy.open_scope(name.as_bytes());
                continue;
            }
            if word == "<" {
                assert!(hierarchy.close_scope());
                continue;
            }
            let (word, signal) = match word.split_once('=') {
                Some((word, signal)) => (word, signal.parse().unwrap()),
                None => (word, stored),
            };
            stored += 1;
            let vector = word.strip_suffix(']').and_then(|word| word.split_once('['));
            let (name, range): (_, Option<(i64, i64)>) = match vector {
                Some((name, range)) => {
                    let (msb, lsb) = range.split_once(':').unwrap_or((range, range));
                    (name, Some((msb.parse().unwrap(), lsb.parse().unwrap())))
                }
                None => (word, None),
            };
            hierarchy.add_var(Var {
                name: name.as_bytes(),
                shape: Shape::Bits(range.map_or(1, |(msb, lsb)| msb.abs_diff(lsb) as u32 + 1)),
                parts: Parts::One(signal),
                range,
                enum_id: None,
            });
        }
        let timescale = Timescale { factor: 1, exponent: -9 };
        let overview =
            Overview { hierarchy, timescale, is_timescale_assumed: false, end_time: 0 };
        let (json, signals) = overview.describe();
        let json = String::from_utf8(json).unwrap();
        let lists = json.split_once("\"scopes\":[").unwrap().1;
        let (scopes, vars) = lists.split_once("],\"vars\":[").unwrap();
        let vars = vars.split_once("],\"enums\"").unwrap().0;
        let field = |entry: &str, name: &str| -> String {
            let value = entry.split_once(&format!("\"{name}\":")).map_or("", |(_, rest)| rest);
            value.split([',', '}']).next().unwrap().trim_matches('"').into()
        };
        let vars = vars.split_inclusive('}').map(|entry| {
            let id: usize = field(entry, "signalId").parse().unwrap();
            let parts = match &signals[id].parts {
                Parts::One(signal) => signal.to_string(),
                Parts::Run { .. } => unreachable!(),
                Parts::List(parts) => {
                    let numbers = parts.iter().map(|part| part.signal.to_string());
                    numbers.collect::<Vec<_>>().join(",")
                }
            };
            let [scope, name, range] = ["scope", "name", "range"].map(|name| field(entry, name));
            format!("{scope}.{name}{range}={parts}")
        });
        let vars = if lists.contains("signalId") { vars.collect() } else { Vec::new() };
        let scopes: Vec<_> = scopes
            .split_inclusive('}')
            .map(|entry| format!("{}:{}", field(entry, "parent"), field(entry, "name")))
            .collect();
        (vars, scopes.join(" "))
    }

    #[test]
    fn orders_scopes_depth_first_and_opens_them_again() {
        let (vars, scopes) =
            describe(false, ">a >c1 p < < r1 >b q < >a x >c2 r < >c1 s < y < r2");
        assert_eq!(scopes, "-1:a 0:c1 0:c2 -1:b");
        let expected =
            ["-1.r1=1", "-1.r2=7", "0.x=3", "0.y=6", "1.p=0", "1.s=5", "2.r=4", "3.q=2"];
        assert_eq!(vars, expected);
        assert!(!Hierarchy::new(false).close_scope());
    }

    #[test]
    fn joins_neighbors_of_one_vector() {
        let joined = |script: &str| describe(true, &format!(">s {script}")).0.join(" ");
        // Either direction, at both ends, and pieces of several bits.
        assert_eq!(joined("a[2] a[1] a[0]"), "0.a[2:0]=0,1,2");
        assert_eq!(joined("a[0] a[1] a[2]"), "0.a[2:0]=2,1,0");
        assert_eq!(joined("a[0] a[-1] a[1]"), "0.a[1:-1]=2,0,1");
        assert_eq!(joined("a[3:2] a[1] a[7:4]"), "0.a[7:1]=2,0,1");
        assert_eq!(joined("a[2]=9 a[1]=8 a[0]=9"), "0.a[2:0]=9,8,9");
        // Gaps, repeated bits, and ranges to the right end a vector.
        assert_eq!(joined("a[3] a[2] a[0]"), "0.a[3:2]=0,1 0.a[0]=2");
        assert_eq!(joined("a[1] a[0] a[0] a[1]"), "0.a[1:0]=0,1 0.a[1:0]=3,2");
        assert_eq!(joined("a[0:1] a[2:3]"), "0.a[0:1]=0 0.a[2:3]=1");
        // So does everything that comes between, but not leaving the scope.
        assert_eq!(joined("a[1] b a[0]"), "0.a[1]=0 0.b=1 0.a[0]=2");
        assert_eq!(joined("a a[1] a[0]"), "0.a=0 0.a[1:0]=1,2");
        assert_eq!(joined("a[1] >t < a[0]"), "0.a[1]=0 0.a[0]=1");
        assert_eq!(joined("a[1] < >s a[0]"), "0.a[1:0]=0,1");
        // Only where the format asks for it, and never outside of the scopes.
        assert_eq!(describe(false, ">s a[1] a[0]").0, ["0.a[1]=0", "0.a[0]=1"]);
        assert_eq!(describe(true, "a[1] a[0]").0, ["-1.a[1]=0", "-1.a[0]=1"]);
    }

    #[test]
    fn describes_the_file() {
        let mut hierarchy = Hierarchy::new(false);
        let unused = [(&b"0"[..], &b"no"[..])];
        hierarchy.add_enum(b"unused", unused);
        let labels = [(&b"00"[..], &b"idle"[..]), (b"01", b"run")];
        let state = hierarchy.add_enum(b"state", labels);
        let same = hierarchy.add_enum(b"state", labels);
        let mut add = |name: &[u8], shape, parts, range, enum_id| {
            hierarchy.add_var(Var { name, shape, parts, range, enum_id })
        };
        let run = Parts::Run { first: 3, count: 2 };
        add(b"s", Shape::Bits(2), Parts::One(0), None, Some(state));
        add(b"t", Shape::Bits(2), Parts::One(0), None, Some(same));
        add(b"v", Shape::Bits(2), run.clone(), Some((1, 0)), None);
        add(b"w", Shape::Bits(2), run.clone(), Some((0, 1)), None);
        add(b"r\"", Shape::Real, Parts::One(1), None, None);
        add(b"n", Shape::Bits(0), Parts::One(2), Some((4, 4)), None);
        let timescale = Timescale { factor: 10, exponent: -12 };
        let overview =
            Overview { hierarchy, timescale, is_timescale_assumed: true, end_time: 1 << 53 };
        let (json, signals) = overview.describe();
        let expected = concat!(
            r#"{"timescale":{"exponent":-12,"factor":10},"isTimescaleAssumed":true,"#,
            r#""endTime":9007199254740992,"#,
            r#""hierarchy":{"scopes":[],"vars":["#,
            r#"{"name":"s","scope":-1,"signalId":0,"width":2,"enumId":0},"#,
            r#"{"name":"t","scope":-1,"signalId":0,"width":2,"enumId":0},"#,
            r#"{"name":"v","scope":-1,"signalId":1,"width":2,"range":"[1:0]"},"#,
            r#"{"name":"w","scope":-1,"signalId":1,"width":2,"range":"[0:1]"},"#,
            r#"{"name":"r\"","scope":-1,"signalId":2,"width":0},"#,
            r#"{"name":"n","scope":-1,"signalId":3,"width":0,"range":"[4]"}],"#,
            r#""enums":[{"labels":{"00":"idle","01":"run"},"name":"state"}]}}"#,
        );
        assert_eq!(String::from_utf8(json).unwrap(), expected);
        assert_eq!(signals[1], Signal { shape: Shape::Bits(2), parts: run });
        assert_eq!((signals.len(), signals[3].shape), (4, Shape::Event));
    }
}
