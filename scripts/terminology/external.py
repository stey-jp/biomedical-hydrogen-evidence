"""Explicit offline acquisition and projection. Raw files never enter the Worker or Git."""
import datetime as dt
import hashlib
import json
import re
import subprocess
import sys
import time
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from urllib.parse import urljoin

ROOT = Path(".generated/sources")
ROOT.mkdir(parents=True, exist_ok=True)
INDEX = "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/0000084783.html"
WIKI = "https://www.wikidata.org/wiki/Special:EntityData/"
QIDS = {"Q11085": "MONDO:0005180", "Q11081": "MONDO:0004975",
        "Q83030": "MONDO:0001627", "Q33767": "MESH:D006225", "Q86": "MESH:D006261"}
SYMP = "a9aa62beaae6c2b64cb0aea43714b386278cf10a"
URLS = {
    "mondo.obo": "https://github.com/monarch-initiative/mondo/releases/download/v2026-12-01/mondo.obo",
    "symp.obo": f"https://raw.githubusercontent.com/DiseaseOntology/SymptomOntology/{SYMP}/src/ontology/symp.obo",
    "nando.rdf": "https://nanbyodata.jp/download/2026-12-18/nando.rdf",
    "mesh.xml": "https://nlmpubs.nlm.nih.gov/projects/mesh/MESH_FILES/xmlmesh/desc2027.xml",
    "mhlw.html": INDEX,
    **{q+".json": WIKI+q+".json" for q in QIDS}
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def download(name, url):
    file = ROOT / name
    temp = file.with_suffix(".part")
    args = ["curl", "-fsSL", "--retry", "3", "-A",
            "BHE/1.0 (https://github.com/stey-jp/biomedical-hydrogen-evidence)"]
    if name.startswith("Q"):
        time.sleep(1)
        if file.exists():
            args += ["-z", str(file)]
    if name == "mesh.xml":
        headers = subprocess.check_output(args + ["-I", url], text=True)
        size = int(re.search(r"(?im)^content-length: (\d+)", headers)[1])
        with temp.open("wb") as out:
            for pos in range(0, size, 20000000):
                end = min(size, pos+20000000)
                subprocess.run(args + ["--range", f"{pos}-{end-1}", url], stdout=out, check=True)
                require(out.tell() == end, "partial MeSH")
    else:
        subprocess.run(args + ["-o", str(temp), url], check=True)
    if temp.exists() and temp.stat().st_size:
        temp.replace(file)
    require(file.exists() and file.stat().st_size, "empty download")


def official_url():
    page = (ROOT / "mhlw.html").read_text()
    urls = re.findall(r'href="([^"]+\.xlsx)"[^>]*>\s*指定難病病名一覧表', page)
    require(len(urls) == 1, "review new or multiple ministry tables")
    return urljoin(INDEX, urls[0])


def checksum(file):
    h = hashlib.sha256()
    with (ROOT / file).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1048576), b""):
            h.update(chunk)
    return h.hexdigest()


def notices():
    # Project only the two (number,name) column pairs and the effective-date bands.
    with zipfile.ZipFile(ROOT / "mhlw.xlsx") as z:
        strings = ["".join(t.text or "" for t in list(item.findall("{*}t")) + list(item.findall("{*}r/{*}t")))
                   for item in ET.fromstring(z.read("xl/sharedStrings.xml"))]
        sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
    title, = [unicodedata.normalize("NFKC", s) for s in strings if "指定難病一覧" in s]
    dates = {}
    for start, end, era, year, month in re.findall(r"(\d+)(?:[~〜](\d+))?は(平成|令和|同)(元|\d+)?年(\d+)月", title):
        if era != "同":
            current = (1988 if era == "平成" else 2018) + int(year.replace("元", "1"))
        for n in range(int(start), int(end or start)+1):
            dates[n] = dt.date(current, int(month), 1).isoformat()
    found = {}
    header = False
    for row in sheet.findall(".//{*}row"):
        cells = {}
        for cell in row.findall("{*}c"):
            v = cell.findtext("{*}v")
            if v:
                cells[cell.get("r")[0]] = strings[int(v)] if cell.get("t") == "s" else v
        if cells.get("A") == "番号":
            header = True
            require(list(cells.values()) == ["番号", "病名"]*2, "changed ministry headers")
        for a, b in ("AB", "CD"):
            if cells.get(a, "").isdigit():
                n = int(cells[a])
                require(n not in found and cells[b].strip(), "duplicate or missing notice")
                found[n] = dict(number=n, officialName=cells[b].strip(), validFrom=dates[n], source="mhlw")
    require(header and found and set(found) == set(dates), "incomplete ministry table")
    return found


def obo(file, prefix):
    text = (ROOT / file).read_text()
    license_path = "by/4.0/" if prefix == "MONDO" else "zero/1.0/"
    require(license_path in text[:30000], "unexpected OBO license")
    for block in text.split("\n[Term]\n")[1:]:
        block = block.split("\n[Typedef]")[0]
        def values(name):
            return re.findall("^"+name+r": (.+)", block, re.M)
        ident, = values("id")
        if not ident.startswith(prefix+":"):
            continue
        if values("is_obsolete") == ["true"]:
            retired[ident] = values("replaced_by")
            continue
        name, = values("name")
        aliases = re.findall(r'^synonym: "([^"]+)" EXACT ', block, re.M)
        parents = [x.split()[0] for x in values("is_a") if x.startswith(prefix+":")]
        xrefs = [x.split()[0] for x in values("xref") if 'source="MONDO:equivalentTo"' in x]
        yield dict(ref=ident, kind="disease" if prefix == "MONDO" else "symptom",
                   labels={"en": name}, aliases={"en": aliases}, parents=parents, xrefs=xrefs)


def nando():
    for item in ET.parse(ROOT / "nando.rdf").getroot():
        ref = item.findtext("{*}identifier", "")
        if not ref.startswith(("NANDO:1", "NANDO:2")):
            continue
        labels = {x.get("{http://www.w3.org/XML/1998/namespace}lang"): x.text for x in item.findall("{*}label")}
        def refs(prop, prefix):
            return [x.replace("_", ":") for tag in item.findall("{*}"+prop)
                    for x in re.findall(prefix+r"_\d+", str(tag.attrib))]
        parents = refs("subClassOf", "NANDO")
        if "NANDO:0000002" in parents or item.findtext("{*}deprecated") == "true":
            retired[ref] = []
            continue
        number = item.findtext("{*}hasNotificationNumber", "")
        yield dict(ref=ref, kind="disease", labels=labels, parents=parents,
                   exact=refs("exactMatch", "MONDO"),
                   number=int(number) if ref.startswith("NANDO:12") and number.isdecimal() else None)


def mesh():
    for _, item in ET.iterparse(ROOT / "mesh.xml"):
        if item.tag != "DescriptorRecord":
            continue
        trees = [x.text for x in item.findall("TreeNumberList/TreeNumber")]
        for kind, branch in (("bodyPart", "A"), ("symptom", "C23.888")):
            paths = [t for t in trees if t.startswith(branch)]
            if not paths:
                continue
            ui = item.findtext("DescriptorUI")
            name = item.findtext("DescriptorName/String")
            concept = item.findtext("ConceptList/Concept[@PreferredConceptYN='Y']/ConceptUI")
            require(ui and name and concept, "MeSH schema changed")
            if name == "Signs and Symptoms":
                require(branch == "C23.888", "check Signs and Symptoms hierarchy")
            yield dict(ref="MESH:"+ui, kind=kind, labels={"en": name}, trees=paths, xrefs=["MESH:"+concept])
        item.clear()


def wiki():
    for q, ref in QIDS.items():
        entity = json.loads((ROOT / (q+".json")).read_text())["entities"][q]
        prop = "P5270" if ref.startswith("MONDO") else "P486"
        values = {x["mainsnak"]["datavalue"]["value"] for x in entity["claims"][prop] if x["rank"] != "deprecated"}
        require(values == {ref.replace("MONDO:", "MONDO_").replace("MESH:", "")}, "ambiguous Wikidata ID")
        labels, aliases = {}, {}
        for lang, keys in {"ja":["ja"], "en":["en"], "zh-Hans":["zh-hans","zh-cn"], "zh-Hant":["zh-hant","zh-tw"]}.items():
            for key in keys:
                if key in entity["labels"]:
                    labels.setdefault(lang, entity["labels"][key]["value"])
                aliases.setdefault(lang, []).extend(x["value"] for x in entity["aliases"].get(key, []))
        yield dict(ref="WIKIDATA:"+q, target=ref, labels=labels, aliases=aliases, revision=entity["lastrevid"])


if __name__ == "__main__":
    if sys.argv[1] == "fetch":
        for file, url in URLS.items():
            download(file, url)
        download("mhlw.xlsx", official_url())
    elif sys.argv[1] == "normalize":
        retired = {}
        data = dict(mondo=list(obo("mondo.obo", "MONDO")), symp=list(obo("symp.obo", "SYMP")),
                    nando=list(nando()), mesh=list(mesh()), wikidata=list(wiki()), mhlw=list(notices().values()))
        files = {**URLS, "mhlw.xlsx": official_url()}
        lock = {f: dict(url=url, sha256=checksum(f), retrieved=dt.date.fromtimestamp((ROOT/f).stat().st_mtime).isoformat())
                for f, url in files.items() if f != "mhlw.html"}
        counts = {k: len(v) for k,v in data.items()}
        print(counts)
        manifest = dict(files=lock, counts=counts)
        (ROOT / "candidate.json").write_text(json.dumps(manifest, indent=2)+"\n")
        approved = json.loads(Path("config/terminology/lock.json").read_text())
        require(approved["counts"] == counts and set(approved["files"]) == set(lock) and
                all((v["url"],v["sha256"]) == (approved["files"][f]["url"],approved["files"][f]["sha256"])
                    for f,v in lock.items()), "unreviewed source changes; inspect candidate.json")
        (ROOT / "external.json").write_text(json.dumps(dict(**data, retired=retired, files=approved["files"]), ensure_ascii=False))
    else:
        raise SystemExit("fetch | normalize")
