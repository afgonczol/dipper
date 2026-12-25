"""Writes reference.json: signals, and what BrainFlow makes of them.

    pip install brainflow numpy && python tests/brainflow/make_reference.py

tests/brainflow.test.ts then holds Dipper's own maths to the same answers.
"""

import json
from pathlib import Path

import numpy as np
from brainflow.data_filter import DataFilter, WindowOperations
from brainflow.ml_model import BrainFlowClassifiers, BrainFlowMetrics, BrainFlowModelParams, MLModel

BANDS = {"delta": (1, 4), "theta": (4, 8), "alpha": (8, 13), "beta": (13, 30), "gamma": (30, 44)}
FS = 256
rng = np.random.default_rng(2026)
out = {"eeg": [], "restfulness": [], "heart": []}

for alpha in (2.0, 8.0, 15.0):
    t = np.arange(512) / FS
    x = alpha * np.sin(2 * np.pi * 10.3 * t) + np.cumsum(rng.normal(0, 1.2, 512)) + rng.normal(0, 3, 512)
    x -= np.polyval(np.polyfit(t, x, 1), t)
    psd = DataFilter.get_psd(x.copy(), FS, WindowOperations.HANNING.value)
    out["eeg"].append({
        "signal": [round(float(v), 5) for v in x],
        "density": [float(v) for v in psd[0][:89]],
        "bands": {name: DataFilter.get_band_power(psd, lo, hi) for name, (lo, hi) in BANDS.items()},
    })

model = MLModel(BrainFlowModelParams(BrainFlowMetrics.RESTFULNESS.value, BrainFlowClassifiers.DEFAULT_CLASSIFIER.value))
model.prepare()
for _ in range(20):
    relative = rng.dirichlet([4, 3, 3, 2, 0.6])
    out["restfulness"].append({
        "bands": dict(zip(BANDS, map(float, relative))),
        "value": float(model.predict(relative)[0]),
    })
model.release()

for bpm in (55, 68, 84, 110):
    n = 64 * 40
    phase = np.cumsum(np.full(n, bpm / 60 / 64)) % 1
    pulse = np.exp(-(((phase - 0.2) / 0.09) ** 2)) + 0.35 * np.exp(-(((phase - 0.5) / 0.1) ** 2))
    ir = 210000 - 1500 * pulse + 300 * np.sin(np.arange(n) / 64 * 1.1) + rng.normal(0, 60, n)
    red = 95000 - 420 * pulse + rng.normal(0, 40, n)
    out["heart"].append({
        "infrared": [int(v) for v in ir],
        "bpm": DataFilter.get_heart_rate(ir[-1024:].copy(), red[-1024:].copy(), 64, 1024),
    })

path = Path(__file__).with_name("reference.json")
path.write_text(json.dumps(out, separators=(",", ":")))
print("wrote", path, path.stat().st_size, "bytes;", "heart:", [round(h["bpm"], 1) for h in out["heart"]])
