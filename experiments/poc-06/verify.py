"""Inspect the synthetic browser-generated DOCX against independent fixture truth."""

from collections import Counter
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
import posixpath
import sys
import xml.etree.ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
M = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
WP = "{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}"
CODE = "  function keepWhitespace(x: number) {\n\treturn x + 1;  \n  }\n"


def text(paragraph):
    return "".join(
        part.text or "" if part.tag == W + "t" else
        "\t" if part.tag == W + "tab" else
        "\n" if part.tag == W + "br" else ""
        for part in paragraph.iter()
    )


def validate_relationships(roots, entries):
    external = []
    for name, relationships in roots.items():
        if not name.endswith(".rels"):
            continue
        directory = name.partition("_rels/")[0]
        for relation in relationships:
            target = relation.attrib["Target"]
            relation_type = relation.attrib["Type"].rsplit("/", 1)[-1]
            assert relation_type not in {"attachedTemplate", "oleObject", "aFChunk", "package", "vbaProject"}, relation_type
            if relation.get("TargetMode") == "External":
                assert relation_type == "hyperlink" and target == "https://example.org/spec", relation.attrib
                external.append(target)
            else:
                assert "\\" not in target and ":" not in target, target
                path = posixpath.normpath(directory + target) if not target.startswith("/") else target.lstrip("/")
                assert path in entries, path
    assert external == ["https://example.org/spec"], external


def inspect(file):
    truth = json.loads((ROOT / "poc-04-07/oracle.json").read_text(encoding="utf-8"))
    evidence = json.loads((file.parent / "generation.json").read_text(encoding="utf-8"))
    assert evidence["bytes"] == file.stat().st_size
    with ZipFile(file) as archive:
        assert archive.testzip() is None
        entries = archive.namelist()
        assert len(set(entries)) == len(entries)
        assert all(not name.startswith("/") and "\\" not in name and ":" not in name
                   and ".." not in PurePosixPath(name).parts for name in entries)
        assert not any("vbaproject" in name.lower() or "embeddings/" in name.lower()
                       or "afchunk" in name.lower() for name in entries)
        roots = {}
        for name in entries:
            if name.endswith((".xml", ".rels")):
                raw = archive.read(name)
                assert b"<!DOCTYPE" not in raw and b"<!ENTITY" not in raw
                roots[name] = ET.fromstring(raw)
        assert not any("macroEnabled" in item.get("ContentType", "") for item in roots["[Content_Types].xml"])
        validate_relationships(roots, entries)
        media = [name for name in entries if name.startswith("word/media/") and name.endswith(".png")]
        assert len(media) == 1
        fixture_image = (ROOT / "poc-05/synthetic-chart.png").read_bytes()
        assert archive.read(media[0]) == fixture_image
    document = roots["word/document.xml"]
    body = document.find(W + "body")
    assert body is not None
    paragraphs = body.findall(W + "p")
    texts = [text(p) for p in paragraphs]
    expected_unicode = [entry["text"] for entry in truth["unicode"]]
    assert texts[-len(expected_unicode):] == expected_unicode, "Unicode or source order changed"
    ordered_fixture_text = [
        "Ordered item one.", "Nested bullet item preserving hierarchy.", "Ordered item two.",
        "Standard and merged cells table", "Merged Header (colSpan=2)", "Notes", "Spans 2 rows",
        "Row 1 Cell 2", "Nested A", "Nested B", "Row 2 Cell 2", "Row 2 Cell 3",
        "Local synthetic raster image",
    ]
    all_texts = [text(p) for p in body.iter(W + "p")]
    assert [line for line in all_texts if line in ordered_fixture_text] == ordered_fixture_text
    for paragraph in paragraphs[-len(expected_unicode):]:
        if text(paragraph) in {"العربية", "العربية ABC 123"}:
            assert paragraph.find(".//" + W + "bidi") is not None
            assert paragraph.find(".//" + W + "rtl") is not None
    assert CODE in texts, "Code-block spaces, tabs, or breaks changed"
    assert any("const  x =\t1;" in line for line in texts), "Inline code whitespace changed"
    assert len(list(document.iter(W + "tbl"))) == 2
    assert any(n.get(W + "val") == "2" for n in document.iter(W + "gridSpan"))
    assert [n.get(W + "val", "continue") for n in document.iter(W + "vMerge")] == ["restart", "continue"]
    assert sum(n.get(W + "val", "on") not in {"off", "false", "0"} for n in document.iter(W + "tblHeader")) == 1
    assert [n.get(W + "val") for n in document.iter(W + "ilvl")] == ["0", "1", "0"]
    chart = next(document.iter(WP + "extent"))
    assert (chart.get("cx"), chart.get("cy")) == ("3048000", "2286000")
    assert next(document.iter(WP + "docPr")).get("descr") == "Local synthetic raster image"
    assert texts.index("Standard and merged cells table") < texts.index("Local synthetic raster image")
    chart_p = next(node for node in paragraphs if next(node.iter(W + "drawing"), None) is not None)
    assert texts[paragraphs.index(chart_p) + 1] == "Local synthetic raster image"
    page = next(document.iter(W + "pgSz"))
    assert [page.get(W + attr) for attr in ("w", "h")] == ["11906", "16838"]
    margins = next(document.iter(W + "pgMar"))
    assert all(margins.get(W + side) == "850" for side in ("top", "bottom", "left", "right"))
    for name in ("word/header1.xml", "word/footer1.xml", "word/numbering.xml"):
        assert name in roots
    fields = [node.text or "" for root in roots.values() for node in root.iter(W + "instrText")]
    fields += [node.get(W + "instr", "") for root in roots.values() for node in root.iter(W + "fldSimple")]
    assert any(field.strip().startswith("TOC") for field in fields), fields
    assert any(field.strip() == "PAGE" for field in fields), fields
    expected_tags = {"inline": "sSup", "fraction": "f", "radical": "rad",
                     "scripts": "sSubSup", "calculus": "nary", "matrix": "m",
                     "native": "f", "duplicate": "sSup"}
    assert [x["id"] for x in evidence["math"]] == [x["id"] for x in truth["math"]]
    known_exceptions = {
        "macro": "unsupported-tex-command",
        "broken-tex": "malformed-or-unsupported",
        "broken-mathml": "malformed-or-unsupported",
        "missing": "warn-no-source",
        "unsafe": "reject-active-markup",
    }
    for case, actual in zip(truth["math"], evidence["math"], strict=True):
        identifier = case["id"]
        assert actual["source"] == case["source"]
        label = f"Math case {identifier}"
        start = next(i for i, line in enumerate(texts) if line == label or line.startswith(label + " "))
        expected_source = f"Source {identifier}: {case['source'] or '(unavailable)'}"
        end = texts.index(expected_source, start + 1)
        equations = [n for p in paragraphs[start:end] for n in p.iter(M + "oMath")]
        native = case["expectedDisposition"] in {"preserve", "one-logical-equation"}
        assert actual["disposition"] == ("native-omml" if native else known_exceptions[identifier]), actual
        assert len(equations) == int(native), (identifier, len(equations))
        if identifier in expected_tags:
            assert next(equations[0].iter(M + expected_tags[identifier]), None) is not None, identifier
        if not native:
            assert actual["disposition"] in texts[start]
    return {
        "bytes": file.stat().st_size,
        "sha256": sha256(file.read_bytes()).hexdigest(),
        "unicodeExact": len(expected_unicode),
        "mathDispositions": dict(Counter(x["disposition"] for x in evidence["math"])),
        "zipEntries": len(entries),
        "elapsedMs": evidence["elapsedMs"],
        "wordVisualAndEditability": "pending",
    }


if __name__ == "__main__":
    artifact = Path(sys.argv[1])
    result = inspect(artifact)
    report = json.dumps(result, indent=2)
    (artifact.parent / "ooxml-verification.json").write_text(report + "\n", encoding="utf-8")
    print(report)
