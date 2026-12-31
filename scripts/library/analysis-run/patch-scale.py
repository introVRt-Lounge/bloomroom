#!/usr/bin/env python3
"""
Give SCALE's MuQ feature step the same memory-saving attention SongFormer's run
uses (`use_fused_attention` in songformer-analyze.py); without it the long pass
needs about 20 GB of GPU memory. Run once on a fresh SCALE checkout.

    patch-scale.py <SCALE checkout> <songformer-analyze.py>
"""

import sys
from pathlib import Path

path = Path(sys.argv[1]) / "src" / "scale" / "preprocess.py"
script = Path(sys.argv[2]).read_text()
fused = script[script.index("def use_fused_attention") : script.index("def main():")]
source = path.read_text()
load = "    model = MuQ.from_pretrained(args.muq_checkpoint).to(device).eval()\n"
head = "def run_ssl(args: argparse.Namespace) -> None:\n"
if "use_fused_attention" not in source:
    assert load in source and head in source, "SCALE's preprocess.py has changed"
    path.write_text(source.replace(head, fused + head, 1).replace(load, "    use_fused_attention(torch)\n" + load))
