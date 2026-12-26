// Runs the Python text/phonetics library (quran-transcript) through Pyodide.
const PY = "https://cdn.jsdelivr.net/pyodide/v0.28.3/full/";
importScripts(PY + "pyodide.js");
let py, B;
async function init() {
  py = await loadPyodide({ indexURL: PY });
  await py.loadPackage("pydantic");
  const get = async (u, t) => { const r = await fetch(u); if (!r.ok) throw new Error(u + " " + r.status); return r[t](); };
  const [zip, quran] = await Promise.all([get("data/pylib.zip", "arrayBuffer"), get("data/quran.json", "text")]);
  py.unpackArchive(zip, "zip", { extractDir: "/lib/wird" });
  py.runPython("import sys; sys.path.insert(0, '/lib/wird')");
  B = py.pyimport("bridge");
  B.load(quran);
}
let q = Promise.resolve();
onmessage = ({ data: m }) => {
  q = q.then(async () => {
    let out = null;
    if (m.fn === "init") await init();
    else out = JSON.parse(B[m.fn](...m.args));
    postMessage({ id: m.id, out });
  }).catch((e) => postMessage({ id: m.id, error: String((e && e.message) || e) }));
};
