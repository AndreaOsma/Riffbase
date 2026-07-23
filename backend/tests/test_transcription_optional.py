"""Optional test: audio -> MusicXML when transcription dependencies are installed."""
import importlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _music21_available() -> bool:
    try:
        import music21  # noqa: F401

        return True
    except ImportError:
        return False


def _transcription_deps_available() -> bool:
    try:
        import music21  # noqa: F401
        import numpy  # noqa: F401
        import onnxruntime  # noqa: F401
        import soundfile  # noqa: F401
        from basic_pitch.inference import predict  # noqa: F401

        return True
    except ImportError:
        return False


@unittest.skipUnless(_music21_available(), "music21 not installed")
class MidiImportOptionalTests(unittest.TestCase):
    def test_midi_file_to_musicxml(self) -> None:
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        from music21 import note, stream

        from modules.audio_to_musicxml import transcribe_audio_to_musicxml

        s = stream.Stream()
        s.append(note.Note("D4", quarterLength=2))
        tmp = tempfile.NamedTemporaryFile(suffix=".mid", delete=False)
        try:
            s.write("midi", fp=tmp.name)
            raw = Path(tmp.name).read_bytes()
        finally:
            Path(tmp.name).unlink(missing_ok=True)
        xml, meta = transcribe_audio_to_musicxml(raw, filename="tiny.mid")
        self.assertIn("<score-partwise", xml)
        self.assertEqual(meta.get("source"), "midi")


@unittest.skipUnless(_transcription_deps_available(), "transcription extras not installed")
class TranscriptionOptionalTests(unittest.TestCase):
    def test_transcribe_sine_to_musicxml(self) -> None:
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        import numpy as np
        import soundfile as sf

        from modules.audio_to_musicxml import transcribe_audio_to_musicxml

        sr = 22050
        t = np.linspace(0, 1.0, int(sr * 1.0), endpoint=False)
        sig = 0.25 * np.sin(2 * np.pi * 440 * t).astype("float32")
        tmp = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
        try:
            sf.write(tmp.name, sig, sr)
            raw = Path(tmp.name).read_bytes()
        finally:
            Path(tmp.name).unlink(missing_ok=True)

        xml, meta = transcribe_audio_to_musicxml(raw, filename="tone.wav")
        self.assertIn("<score-partwise", xml)
        self.assertGreater(meta.get("note_events", 0), 0)

    def test_api_transcribe_route(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["RIFFBASE_DB_PATH"] = str(Path(self.tmp.name) / "riffbase.db")
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        sys.modules.pop("app", None)
        import numpy as np
        import soundfile as sf

        mod = importlib.import_module("app")
        client = mod.app.test_client()
        create = client.post("/api/songs", json={"title": "Transcribe Me"})
        self.assertEqual(create.status_code, 201)
        sid = create.get_json()["id"]
        sr = 22050
        t = np.linspace(0, 0.8, int(sr * 0.8), endpoint=False)
        sig = 0.2 * np.sin(2 * np.pi * 523.25 * t).astype("float32")
        buf = io.BytesIO()
        sf.write(buf, sig, sr, format="WAV")
        buf.seek(0)
        res = client.post(
            f"/api/songs/{sid}/transcribe-audio?apply=1",
            data={"file": (buf, "clip.wav")},
            content_type="multipart/form-data",
        )
        self.assertEqual(res.status_code, 200, res.get_data(as_text=True))
        body = res.get_json()
        self.assertTrue(body.get("ok"))
        self.assertTrue(body.get("saved"))
        self.assertIn("musicxml", body)
        get_xml = client.get(f"/api/songs/{sid}/musicxml")
        self.assertEqual(get_xml.status_code, 200)
        self.assertIn("<score-partwise", get_xml.get_data(as_text=True))

    def tearDown(self) -> None:
        if hasattr(self, "tmp"):
            self.tmp.cleanup()
