//! Splits the names of variables as VCD and FST have them, with the ranges and indices in them.

/// A name in its parts, for `Hierarchy`.
#[derive(Debug, PartialEq)]
pub struct VarName<'a> {
    /// The scopes to open in the current one, outermost first: an array and its outer indices.
    pub scopes: Vec<&'a [u8]>,
    pub name: &'a [u8],
    /// Left bound first.
    pub range: Option<(i64, i64)>,
}

/// Takes the parts in brackets off the end of a name, with or without spaces between them:
/// - The last one is the range, if it is one for `width` bits: `data [7:0]`, or `a[3]` with one
///   bit.
/// - Those left are the indices of an array. Each array is a scope and its elements are variables:
///   `mem[1][2] [7:0]` is `[2]` with the range `[7:0]`, in the scope `[1]` of the scope `mem`.
///
/// `width` is the one that the file declares, also for variables that are no vectors. So the FST
/// reader passes 0 for a string or an event whose length is 0, and their `a [1]` is an element,
/// but in a VCD file, where an event has the width 1, it is a range.
pub fn split_name(text: &[u8], width: u32) -> VarName<'_> {
    let mut rest = text.trim_ascii();
    let mut range = None;
    if let Some((before, brackets)) = split_brackets(rest) {
        range = parse_range(brackets).filter(|&bounds| !before.is_empty() && fits(bounds, width));
        if range.is_some() {
            rest = before;
        }
    }
    let mut name = rest;
    let mut scopes = Vec::new();
    while let Some((before, brackets)) = split_brackets(rest) {
        if scopes.is_empty() {
            name = brackets;
        } else {
            // What was taken for the array itself ends with an index too.
            *scopes.last_mut().unwrap() = brackets;
        }
        scopes.push(before);
        rest = before;
    }
    scopes.reverse();
    VarName { scopes, name, range }
}

/// `a[1] [0]` is `a[1]` and `[0]`.
fn split_brackets(text: &[u8]) -> Option<(&[u8], &[u8])> {
    if !text.ends_with(b"]") {
        return None;
    }
    let open = text.iter().rposition(|&byte| byte == b'[')?;
    Some((text[..open].trim_ascii_end(), &text[open..]))
}

/// `[7:0]` or `[3]`, spaces allowed.
fn parse_range(brackets: &[u8]) -> Option<(i64, i64)> {
    let text = std::str::from_utf8(&brackets[1..brackets.len() - 1]).ok()?;
    let (msb, lsb) = text.split_once(':').unwrap_or((text, text));
    Some((msb.trim().parse().ok()?, lsb.trim().parse().ok()?))
}

fn fits((msb, lsb): (i64, i64), width: u32) -> bool {
    msb.abs_diff(lsb).checked_add(1) == Some(width.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_names() {
        let split = |text: &str, width| {
            let VarName { scopes, name, range } = split_name(text.as_bytes(), width);
            let mut parts = scopes;
            parts.push(name);
            let parts = parts.into_iter().map(String::from_utf8_lossy);
            (parts.collect::<Vec<_>>().join("|"), range)
        };
        let expected = [
            ("clk", 1, "clk", None),
            ("data", 8, "data", None),
            ("data [7:0]", 8, "data", Some((7, 0))),
            ("data[0:7]", 8, "data", Some((0, 7))),
            (" a[ -1 : 2 ] ", 4, "a", Some((-1, 2))),
            ("a [3]", 1, "a", Some((3, 3))),
            ("a [-3]", 1, "a", Some((-3, -3))),
            // Not a range for this width, or none at all.
            ("a [3]", 4, "a|[3]", None),
            ("a [3:0]", 1, "a|[3:0]", None),
            ("a [x:0]", 8, "a|[x:0]", None),
            ("a[]", 1, "a|[]", None),
            ("a[99999999999999999999]", 1, "a|[99999999999999999999]", None),
            ("a[-9223372036854775808:9223372036854775807]", 0,
             "a|[-9223372036854775808:9223372036854775807]", None),
            // Elements of arrays.
            ("mem[1] [7:0]", 8, "mem|[1]", Some((7, 0))),
            ("mem[1][2]", 8, "mem|[1]|[2]", None),
            ("mem [1] [2][3]", 1, "mem|[1]|[2]", Some((3, 3))),
            ("m[1][2][3] [1:0]", 2, "m|[1]|[2]|[3]", Some((1, 0))),
            // Brackets elsewhere are part of the name.
            ("s[1].f", 1, "s[1].f", None),
            ("s[1].f[2][3]", 1, "s[1].f|[2]", Some((3, 3))),
            ("\\a[1]_b [2]", 1, "\\a[1]_b", Some((2, 2))),
            ("a]", 1, "a]", None),
            ("a[", 1, "a[", None),
            ("[0]", 1, "|[0]", None),
            ("[0][1]", 1, "|[0]", Some((1, 1))),
            ("", 1, "", None),
            // Without a width.
            ("a [1]", 0, "a|[1]", None),
        ];
        for (text, width, parts, range) in expected {
            assert_eq!(split(text, width), (parts.into(), range), "{text} of {width} bits");
        }
    }
}
