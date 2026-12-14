"""Check every section boundary and image occurrence without normalizing Unicode."""
from collections import Counter
import importlib.util
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
from zipfile import ZipFile

sys.dont_write_bytecode = True
ORACLE = Path(__file__).resolve().parents[1] / "poc-04-07" / "oracle.json"
try:
    from pypdf import PdfReader, __version__ as pypdf_version
    spec = importlib.util.spec_from_file_location("pdf_reference", Path(__file__).resolve().parents[1] / "poc-05/compare-pdf.py")
    reference = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reference)
except ModuleNotFoundError:
    PdfReader = None
    pypdf_version = None
    reference = None

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
M = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
WP = "{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}"
CODE = "  function keepWhitespace(x: number) {\n\treturn x + 1;  \n  }"

def _sequence(expected, observed):
    counts = Counter(observed)
    return {
        "expected": len(expected),
        "observed": len(observed),
        "exactOrder": observed == expected,
        "missing": [item for item in expected if counts[item] == 0],
        "duplicates": sorted(item for item, count in counts.items() if count > 1),
    }

def _exact(expected, observed):
    return {
        "expected": expected,
        "observed": observed,
        "expectedCodePoints": [ord(c) for c in expected],
        "observedCodePoints": None if observed is None else [ord(c) for c in observed],
    }

def inspect(file, kind, target):
    unicode = json.loads(ORACLE.read_text(encoding="utf-8"))["unicode"]
    expected = [f"{i:04d}" for i in range(1, target + 1)]
    seq_fn = reference.sequence if reference else _sequence
    exact_fn = reference.exact if reference else _exact
    checks = {}
    if file.suffix == ".pdf":
        if PdfReader is not None and reference is not None:
            reader = PdfReader(file)
            lines = [line for page in reader.pages for line in page.extract_text().split("\n")]
            draws = reference.images(reader) if kind == "image" else []
            checks = {"pages": len(reader.pages), "imageDraws": len(draws), "extractor": "pypdf " + pypdf_version}
        else:
            raw = file.read_bytes().decode("latin1")
            pages = len(re.findall(r"/Type\s*/Page\b", raw))
            img_objs = len(re.findall(r"/Subtype\s*/Image\b", raw)) if kind == "image" else 0
            checks = {
                "pages": pages,
                "imageDraws": img_objs,
                "hasFonts": bool(re.search(r"/Type\s*/Font\b", raw)),
                "hasToUnicode": bool(re.search(r"/ToUnicode\b", raw)),
                "extractor": "stdlib-structural-pdf-only (pypdf unavailable)",
                "textExtractionUnavailable": True,
            }
            lines = []
    else:
        with ZipFile(file) as archive:
            assert archive.testzip() is None
            root = ET.fromstring(archive.read("word/document.xml"))
        lines = []
        for p in root.iter(W + "p"):
            lines.append("".join(
                (node.text or "") if node.tag == W + "t" else "\t" if node.tag == W + "tab"
                else "\n" if node.tag == W + "br" else "" for node in p.iter()
            ))
        checks = {
            "imageDraws": len(list(root.iter(WP + "extent"))),
            "equations": len(list(root.iter(M + "oMath"))),
            "tableCount": len(list(root.iter(W + "tbl"))),
            "codeExactBlocks": sum(line == CODE for line in lines),
        }
    content = "\n".join(lines)
    for marker in ("SECTION", "END"):
        checks[marker.lower()] = seq_fn(expected, re.findall(rf"\bPOC08 {marker} (\d{{4}})\b", content))
    checks["expectedImageDraws"] = target * 2 if kind == "image" else 0
    if kind == "mixed":
        anchors = {line: idx for idx, line in enumerate(lines) if re.fullmatch(r"POC08 SECTION \d{4}", line)}
        differences = []
        for i, identifier in enumerate(expected):
            sample = unicode[i % len(unicode)]["text"]
            start = anchors.get("POC08 SECTION " + identifier)
            observed = lines[start + 1] if start is not None and start + 1 < len(lines) else None
            if sample != observed:
                differences.append({"section": identifier, **exact_fn(sample, observed)})
        checks["unicodeExact"] = target - len(differences)
        checks["unicodeDifferences"] = differences
    return checks

if __name__ == "__main__":
    path = Path(sys.argv[1])
    result = inspect(path, sys.argv[2], int(sys.argv[3]))
    path.with_suffix(path.suffix + ".verification.json").write_text(json.dumps(result, ensure_ascii=True, indent=2), encoding="utf-8")
    print(json.dumps({key: value for key, value in result.items() if key != "unicodeDifferences"}))
