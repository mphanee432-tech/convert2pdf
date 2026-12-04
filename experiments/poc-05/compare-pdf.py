"""Compare six synthetic native-print PDFs with independent source expectations."""

import argparse
from collections import Counter
import json
from pathlib import Path
import re

from pypdf import PdfReader, __version__

ORACLE = Path(__file__).resolve().parent.parent / "poc-04-07" / "oracle.json"
UNICODE_HEADING = "Multilingual & Unicode (16 POC-04/07 cases)"
INLINE = "const  x =\t1;"
BLOCK = "  function keepWhitespace(x: number) {\n\treturn x + 1;  \n  }"
VARIANTS = {
    "fidelity-A4-portrait-15": 0,
    "fidelity-A4-landscape-15": 0,
    "fidelity-A3-portrait-20": 0,
    "fidelity-Letter-portrait-15": 0,
    "mixed-A4-portrait-15": 3,
    "text-A4-portrait-15": 9,
}
PARAGRAPH = (
    "verifying natural page flow, searchable ordinary text, heading break-after avoidance, "
    "and absence of silent truncation across A4 print boundaries. Repeated deterministic text "
    "ensures predictable pagination without external assets."
)


def code_points(text):
    return [f"U+{ord(char):04X}" for char in text] if text is not None else None


def exact(expected, observed):
    result = {"matches": expected == observed}
    if not result["matches"]:
        result.update(expected=expected, observed=observed,
                      expectedCodePoints=code_points(expected),
                      observedCodePoints=code_points(observed))
    return result


def sequence(expected, observed):
    return {
        "expectedCount": len(expected), "observedCount": len(observed),
        "missing": list((Counter(expected) - Counter(observed)).elements()),
        "extraOrDuplicated": list((Counter(observed) - Counter(expected)).elements()),
        "exactOrder": expected == observed,
        **({"observedOrder": observed} if expected != observed else {}),
    }


def fidelity(raw, oracle):
    _, heading, tail = raw.partition(UNICODE_HEADING)
    lines = [line for line in tail.split("\n") if line] if heading else []
    # Align by source ordinal only when the complete line inventory is available.
    aligned = len(lines) == len(oracle)
    samples = {
        item["id"]: exact(item["text"], lines[i] if aligned else None)
        for i, item in enumerate(oracle)
    }
    inline = re.search(r"(const[^\n;]*;)(?=[ \t]*,\s*inline math)", raw)
    block = re.search(r"(?m)^[^\n]*function keepWhitespace[^\n]*\n[^\n]*\n[^\n]*\}", raw)
    return {
        "unicodeExpected": len(oracle), "unicodeObservedLines": len(lines),
        "unicodeExact": sum(sample["matches"] for sample in samples.values()),
        "unicode": samples,
        **({"unalignedUnicodeLines": lines} if not aligned else {}),
        "inlineCode": exact(INLINE, inline[1] if inline else None),
        "blockCode": exact(BLOCK, block[0] if block else None),
    }


def semantic(raw, paragraphs):
    layout = " ".join(re.sub(r"\bbreak-\s*\nafter\b", "break-after", raw).split())
    ids = [f"{section}.{n}" for section in range(1, 13) for n in range(1, paragraphs + 1)]
    rows = [f"{section}.{row}" for section in (3, 6, 9, 12) for row in range(1, 7)] if paragraphs == 3 else []
    return {
        "headings": sequence([str(n) for n in range(1, 13)],
                             re.findall(r"Section (\d+): Pagination Flow", layout)),
        "paragraphs": sequence(ids, re.findall(r"Synthetic multipage paragraph (\d+\.\d+)\b", layout)),
        "paragraphTextMismatches": [
            marker for marker in ids
            if layout.count(f"Synthetic multipage paragraph {marker} {PARAGRAPH}") != 1
        ],
        "tableRows": sequence(rows, re.findall(r"\bItem (\d+\.\d+)\b", layout)),
        "tableCellMismatches": [
            marker for marker in rows
            for section, row in [map(int, marker.split("."))]
            if layout.count(f"Item {marker} Deterministic value {section * 10 + row - 1} across page boundaries.") != 1
        ],
        "codeBlocks": {
            str(n): exact(
                f"// Section {n} code block\nexport function step{n}(n: number) {{\n  return n * {n};\n}}",
                match[0] if (match := re.search(rf"(?m)^// Section {n} code block[^\n]*\n[^\n]*\n[^\n]*\n[^\n]*\}}", raw)) else None,
            )
            for n in (range(2, 13, 2) if paragraphs == 3 else ())
        },
    }


def images(reader):
    result = []
    for number, page in enumerate(reader.pages, 1):
        xobjects = page["/Resources"].get("/XObject")
        if xobjects is None:
            continue
        xobjects = xobjects.get_object()
        for operands, operator in page.get_contents().operations:
            if operator != b"Do" or operands[0] not in xobjects:
                continue
            resource = xobjects[operands[0]].get_object()
            if resource.get("/Subtype") == "/Image":
                result.append({"page": number, "width": resource["/Width"],
                               "height": resource["/Height"]})
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    oracle = json.loads(ORACLE.read_text(encoding="utf-8"))["unicode"]
    for item in oracle:
        if list(map(ord, item["text"])) != item["codePoints"]:
            raise ValueError(f"Unicode oracle text and code points disagree for {item['id']}")
    report = {
        "extractor": "pypdf", "version": __version__,
        "limitations": [
            "No Unicode normalization. Unicode alignment assumes one nonempty extracted line per sample.",
            "Code compares visible extracted lines, excluding the final source newline; PDF extraction may lose whitespace.",
            "Only semantic comparisons collapse whitespace and rejoin the known break-after line wrap.",
            "Image placements count direct page image draws; inspect page rasters for visual fidelity.",
        ],
        "variants": {},
    }
    for name, paragraphs in VARIANTS.items():
        reader = PdfReader(args.directory / f"{name}.pdf")
        raw = "\n".join(page.extract_text() for page in reader.pages)
        checks = semantic(raw, paragraphs) if paragraphs else fidelity(raw, oracle)
        report["variants"][name] = {
            "pages": len(reader.pages), "images": images(reader), **checks,
        }
    print(json.dumps(report, indent=2, ensure_ascii=True))


if __name__ == "__main__":
    main()
