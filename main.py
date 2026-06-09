import os
import json
import re
import base64
import asyncio
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Query
from fastapi.responses import StreamingResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.types import Scope, Receive, Send
from dotenv import load_dotenv
from huggingface_hub import InferenceClient

load_dotenv()

SERVER_TOKEN = os.getenv("HF_API_TOKEN", "")
VOICE_MODEL = os.getenv("VOICE_MODEL", "espnet/kan-bayashi_ljspeech_vits")
TEXT_MODEL = os.getenv("TEXT_MODEL", "Qwen/Qwen2.5-72B-Instruct")

STATIC_DIR = Path(__file__).parent / "static"

class NoCacheStaticFiles(StaticFiles):
    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                headers = message.get("headers", [])
                headers = [h for h in headers if h[0].lower() not in (b"cache-control", b"etag")]
                headers.append((b"cache-control", b"no-store, no-cache, must-revalidate, max-age=0"))
                message["headers"] = headers
            await send(message)
        await super().__call__(scope, receive, send_wrapper)

app = FastAPI(title="StoryForge")
app.mount("/static", NoCacheStaticFiles(directory=str(STATIC_DIR)), name="static")

SYSTEM_PROMPT = """You are a professional screenwriter. Write a short film script based on the user's story idea.

Rules:
- Format as standard screenplay scenes with scene headings (INT./EXT. LOCATION - DAY/NIGHT)
- After each scene heading, include exactly one [visual: ...] tag with a concise scene description
- Include 2-3 lines of dialogue or action per scene
- Keep characters (names, descriptions) consistent across all scenes
- Aim for 4-8 scenes total
- Keep each [visual:] prompt concise
- CRITICAL: Every single [visual:] tag MUST include character appearance descriptions (clothing, build, key features) so characters look identical across all scenes
- CRITICAL: When revisiting a location, describe it identically so it is visually recognizable between shots

Example:
INT. ABANDONED MANSION - NIGHT
[visual: wide shot of a decaying Victorian foyer with peeling purple wallpaper, a single flickering gas lamp casting long shadows across a cracked floor, a gaunt stranger in a tattered trench coat stands in the doorway]
STRANGER
Hello?
A floorboard creaks under their foot, dust swirling in the cold light."""


def get_client(token: Optional[str] = None) -> InferenceClient:
    return InferenceClient(token=token or SERVER_TOKEN)


@app.get("/")
async def index():
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.post("/api/parse-visuals")
async def parse_visuals(body: dict):
    script = body.get("script", "")
    matches = re.findall(r'\[visual:\s*(.*?)\]', script, re.IGNORECASE)
    visuals = [{"index": i + 1, "prompt": m.strip()} for i, m in enumerate(matches)]
    return {"visuals": visuals}


@app.post("/api/generate-script")
async def generate_script(body: dict):
    topic = body.get("topic", "")
    duration_seconds = body.get("duration_seconds", 30)
    details = body.get("details", "")
    token = body.get("token", None)
    scene_count = max(1, round(duration_seconds / 4))
    details_block = f"\nAdditional context: {details}\n" if details else ""
    prompt = f"{SYSTEM_PROMPT}\n\nStory idea: {topic}{details_block}\nThis is a {duration_seconds}-second YouTube Short. Generate {scene_count} scenes.\n\nScript:"

    try:
        client = get_client(token)
        response = client.chat_completion(
            model=TEXT_MODEL,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=2048,
            temperature=0.8
        )
        return {"script": response.choices[0].message.content.strip()}
    except Exception as e:
        return {"error": str(e)[:300]}


@app.post("/api/generate-speech")
async def generate_speech(body: dict):
    text = body.get("text", "")
    token = body.get("token", None)
    try:
        client = get_client(token)
        audio_bytes = client.text_to_speech(text, model=VOICE_MODEL)
        return {"audio_b64": base64.b64encode(audio_bytes).decode("utf-8"), "format": "wav"}
    except Exception as e:
        return {"error": str(e)[:200]}


@app.get("/api/generate-all-speech")
async def generate_all_speech(
    texts: str = Query(...),
    token: Optional[str] = Query(None)
):
    parsed = json.loads(texts)

    async def event_stream():
        for item in parsed:
            index = item.get("index", 0)
            text = item.get("prompt", item.get("text", ""))
            try:
                client = get_client(token)
                audio_bytes = await asyncio.to_thread(client.text_to_speech, text, model=VOICE_MODEL)
                b64 = base64.b64encode(audio_bytes).decode("utf-8")
                yield f"data: {json.dumps({'index': index, 'audio_b64': b64, 'format': 'wav', 'status': 'done'})}\n\n"
            except Exception as e:
                yield f"data: {json.dumps({'index': index, 'error': str(e)[:200], 'status': 'failed'})}\n\n"
        yield f"data: {json.dumps({'status': 'complete'})}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")
