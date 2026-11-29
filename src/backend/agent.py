import asyncio
import json
import logging
import os
from typing import Dict, Optional, Set
import numpy as np
from dotenv import load_dotenv

load_dotenv()

from livekit.agents import AutoSubscribe, JobContext, JobRequest, WorkerOptions, cli, stt
from livekit.agents.stt import StreamAdapter
from livekit import rtc
from livekit.plugins import openai, silero
from src.backend import local_ai

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("babel-fish-agent")
logger.setLevel(logging.INFO)

class AgentState:
    def __init__(self, ctx: JobContext):
        self.ctx = ctx
        self.participant_langs: Dict[str, str] = {}
        self.participant_prefs: Dict[str, dict] = {}
        
        ollama_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
        if not ollama_url.endswith("/v1"):
            ollama_url = f"{ollama_url.rstrip('/')}/v1"
            
        self.llm_plugin = openai.LLM(
            model=os.getenv("TRANSLATION_MODEL", "translategemma:4b"),
            base_url=ollama_url,
            api_key="ollama",
            temperature=0.0,
            timeout=15.0
        )


LANGUAGE_MAP = {
    "en": ("English", "en"),
    "vi": ("Vietnamese", "vi"),
    "ja": ("Japanese", "ja"),
    "ko": ("Korean", "ko"),
    "zh": ("Chinese", "zh"),
    "fr": ("French", "fr"),
    "de": ("German", "de"),
    "es": ("Spanish", "es"),
    "ru": ("Russian", "ru"),
    "it": ("Italian", "it"),
    "pt": ("Portuguese", "pt"),
    "th": ("Thai", "th"),
    "id": ("Indonesian", "id"),
    "hi": ("Hindi", "hi"),
    "ar": ("Arabic", "ar"),
}

async def publish_room_record(ctx: JobContext, payload: dict, topic: str = "records"):
    """
    Deliver subtitle/translation payload via 3 redundant paths:
    1. LiveKit Agent WebRTC DataChannel (local_participant.publish_data)
    2. LiveKit Server HTTP API (LiveKitAPI.room.send_data)
    3. Backend FastAPI WebSocket (/api/v1/meetings/{id}/agent-subtitle -> /ws/meeting-events/{id})
    """
    encoded = json.dumps(payload).encode("utf-8")

    # Path 1: Agent WebRTC DataChannel
    try:
        await ctx.room.local_participant.publish_data(encoded, topic=topic)
    except Exception as e:
        logger.debug(f"local_participant.publish_data notice: {e}")

    # Path 2: LiveKit Server HTTP API
    try:
        from livekit.api import LiveKitAPI
        from livekit.protocol.room import SendDataRequest
        from livekit.protocol.models import DataPacket

        lk_url = os.getenv("LIVEKIT_URL", "ws://livekit:7880")
        http_lk_url = lk_url.replace("ws://", "http://").replace("wss://", "https://")
        api_key = os.getenv("LIVEKIT_API_KEY", "devkey")
        api_secret = os.getenv("LIVEKIT_API_SECRET", "secret")
        async with LiveKitAPI(http_lk_url, api_key, api_secret) as api:
            req = SendDataRequest(
                room=ctx.room.name,
                data=encoded,
                kind=DataPacket.Kind.RELIABLE,
                topic=topic,
            )
            await api.room.send_data(req)
    except Exception as e:
        logger.debug(f"LiveKitAPI.room.send_data notice: {e}")

    # Path 3: Backend FastAPI WebSocket relay & DB persistence
    try:
        import requests
        room_name = ctx.room.name or ""
        meeting_id = room_name.replace("meeting-", "", 1) if room_name.startswith("meeting-") else room_name
        if meeting_id and topic == "records":
            backend_url = os.getenv("BACKEND_INTERNAL_URL", "http://backend:8000")
            await asyncio.to_thread(
                requests.post,
                f"{backend_url}/api/v1/meetings/{meeting_id}/agent-subtitle",
                json=payload,
                timeout=2.5,
            )
    except Exception as e:
        logger.debug(f"Backend agent-subtitle relay notice: {e}")


async def process_translation(state: AgentState, source_text: str, source_participant: rtc.RemoteParticipant, target_lang: str, source_lang: str = "vi"):
    """Translate text quickly for realtime subtitles using CTranslate2 / online translator with LLM fallback."""
    source_l = (source_lang or "vi").lower().split("-")[0]
    target_l = (target_lang or "en").lower().split("-")[0]
    logger.info(f"Translating ({source_l} -> {target_l}): {source_text}")

    try:
        from src.backend import ct2_translator

        def _fast_translate() -> Optional[str]:
            if source_l == "vi" and target_l == "en":
                return ct2_translator.translate_vi_to_en(source_text)
            elif source_l == "en" and target_l == "vi":
                return ct2_translator.translate_en_to_vi(source_text)
            elif source_l == "vi":
                return ct2_translator.translate_vi_to_en(source_text)
            else:
                return ct2_translator.translate_en_to_vi(source_text)

        translated_text = await asyncio.to_thread(_fast_translate)

        # Fallback to Ollama LLM plugin only if fast translator returned nothing
        if not translated_text:
            target_lang_name, _ = LANGUAGE_MAP.get(target_l, (target_l.capitalize(), target_l))
            prompt = (
                f"You are a professional realtime subtitle translator. Directly translate the input text to {target_lang_name}.\n"
                f"Output ONLY the direct translation without quotes, greetings, or explanations:\n\n{source_text}"
            )
            from livekit.agents.llm import ChatContext
            chat_ctx = ChatContext()
            chat_ctx.add_message(role="user", content=prompt)
            stream = state.llm_plugin.chat(chat_ctx=chat_ctx)

            llm_text = ""
            async for chunk in stream:
                if chunk.delta and chunk.delta.content:
                    llm_text += chunk.delta.content
            translated_text = llm_text.strip().strip('"').strip("'")

        if not translated_text:
            return

        # Broadcast to 'records' topic via all 3 paths so Records tab and subtitles show translation immediately
        record_update = {
            "type": "translation_record",
            "participant_identity": source_participant.identity,
            "participant_name": source_participant.name or source_participant.identity,
            "original_text": source_text,
            "translated_text": translated_text,
            "from_language": source_l,
            "to_language": target_l,
            "is_final": True,
            "source": "agent",
        }
        await publish_room_record(state.ctx, record_update, topic="records")
        logger.info(f"Translation finished ({source_l}->{target_l}): '{translated_text}'")
    except Exception as e:
        logger.error(f"Translation Pipeline Error for {target_l}: {e}")

async def entrypoint(ctx: JobContext):
    dotenv_path = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), ".env")
    load_dotenv(dotenv_path, override=True)
    logger.info(f"Babel Fish Agent starting... API KEY starts with: {os.getenv('OPENAI_API_KEY', '')[:10]}")
    
    # Connect immediately to prevent LiveKit 10s watchdog timeout
    await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)

    existing_agents = [
        p.identity
        for p in ctx.room.remote_participants.values()
        if (
            p.identity.startswith("agent-")
            or "agent" in p.identity.lower()
            or getattr(p, "kind", None) == rtc.ParticipantKind.PARTICIPANT_KIND_AGENT
        )
    ]
    if existing_agents:
        logger.warning(
            f"Duplicate agent detected in {ctx.room.name} (existing: {existing_agents}); this job will exit."
        )
        ctx.shutdown(reason="duplicate agent")
        return

    state = AgentState(ctx)

    models_ready = asyncio.Event()
    async def load_models_task():
        logger.info("Preloading STT, VAD, and CTranslate2 models in background thread...")
        try:
            from src.backend import ct2_translator
            ct2_translator.preload_models(vi_en=True, en_vi=True)
        except Exception as e:
            logger.warning(f"CTranslate2 preload notice: {e}")
        await asyncio.to_thread(local_ai.preload_models)
        models_ready.set()
        logger.info("Models preloaded successfully.")
        
    asyncio.create_task(load_models_task())

    # Initialize preferences for participants already in the room
    logger.info(f"Agent connected. Remote participants: {len(ctx.room.remote_participants)}")
    for p in ctx.room.remote_participants.values():
        if (
            p.identity.startswith("agent-")
            or "agent" in p.identity.lower()
            or getattr(p, "kind", None) == rtc.ParticipantKind.PARTICIPANT_KIND_AGENT
        ):
            logger.info(f"Skipping agent participant: {p.identity}")
            continue

        logger.info(f"Found participant: {p.identity}, attributes: {p.attributes}, metadata: {p.metadata}")
        if p.attributes:
            enabled = p.attributes.get("translation_enabled") == "true"
            source = p.attributes.get("translation_source", "")
            state.participant_prefs[p.identity] = {
                "translation_enabled": enabled,
                "translation_source": source
            }
            logger.info(f"Initial prefs for {p.identity}: {state.participant_prefs[p.identity]}")

    # target_lang: Ngôn ngữ user đang sử dụng và là ngôn ngữ đích muốn dịch ra
    def get_participant_language(p: rtc.RemoteParticipant) -> str:
        """Extract language from participant attributes, metadata, or fallback to 'vi'"""
        try:
            if p and p.attributes and p.attributes.get("spoken_language"):
                return p.attributes.get("spoken_language", "vi")
            if p and p.metadata:
                meta = json.loads(p.metadata)
                return meta.get("target_lang", "vi")
        except Exception:
            pass
        return "vi"

    @ctx.room.on("participant_attributes_changed")
    def on_attributes_changed(changed_attributes: dict, participant: rtc.RemoteParticipant):
        attrs = participant.attributes
        enabled = attrs.get("translation_enabled") == "true"
        source = attrs.get("translation_source", "")
        spoken = attrs.get("spoken_language", "vi")
        client_stt = attrs.get("client_stt", "standby")
        state.participant_prefs[participant.identity] = {
            "translation_enabled": enabled,
            "translation_source": source,
            "spoken_language": spoken,
            "client_stt": client_stt,
        }
        logger.info(f"Updated preferences for {participant.identity}: {state.participant_prefs[participant.identity]}")

    async def handle_track(track: rtc.Track, participant: rtc.RemoteParticipant):
        logger.info(f"Waiting for AI models to finish loading before processing track from {participant.identity}...")
        await models_ready.wait()
        
        lang = get_participant_language(participant)
        logger.info(f"Participant {participant.identity} using language: {lang}")
        audio_stream = rtc.AudioStream(track)
        
        whisper_stt = local_ai.FasterWhisperSTT(language=lang)
        stt_plugin = local_ai.RealtimeStreamAdapter(
            stt=whisper_stt,
            vad=local_ai.get_vad()
        )
        stt_stream = stt_plugin.stream()
        
        async def feed_stt():
            try:
                frame_count = 0
                skipped_notice_logged = False
                async for event in audio_stream:
                    p_attrs = participant.attributes or {}
                    spoken = p_attrs.get("spoken_language")
                    if spoken and spoken in ("vi", "en") and whisper_stt._language != spoken:
                        logger.info(f"Participant {participant.identity} switched spoken_language: {whisper_stt._language} -> {spoken}")
                        whisper_stt._language = spoken
                        if hasattr(stt_stream, "_speech_buffer"):
                            stt_stream._speech_buffer = []
                        if hasattr(stt_stream, "_latest_interim"):
                            stt_stream._latest_interim = ""

                    if p_attrs.get("client_stt") == "active":
                        if not skipped_notice_logged:
                            logger.info(f"Participant {participant.identity} has active client_stt. Pausing server feed_stt.")
                            skipped_notice_logged = True
                        continue
                    skipped_notice_logged = False

                    if frame_count == 0:
                        logger.info(f"Received first audio frame. Sample rate: {event.frame.sample_rate}, Channels: {event.frame.num_channels}")
                    frame_count += 1
                    if frame_count % 100 == 0:
                        pcm = np.frombuffer(event.frame.data, dtype=np.int16)
                        rms = float(np.sqrt(np.mean(pcm.astype(np.float32)**2))) if len(pcm) > 0 else 0.0
                        max_amp = int(np.max(np.abs(pcm))) if len(pcm) > 0 else 0
                        muted_str = " [TRACK MUTED]" if getattr(track, "muted", False) else ""
                        logger.info(f"Pushed {frame_count} frames to STT for {participant.identity}{muted_str} (frame RMS={rms:.2f}, peak={max_amp})")
                    stt_stream.push_frame(event.frame)
                stt_stream.end_input()
            except Exception as e:
                logger.error(f"Error in feed_stt for {participant.identity}: {e}", exc_info=True)
                
        asyncio.create_task(feed_stt())

        try:
            async for event in stt_stream:
                is_final = event.type == stt.SpeechEventType.FINAL_TRANSCRIPT
                is_interim = event.type == stt.SpeechEventType.INTERIM_TRANSCRIPT
                
                if is_final or is_interim:
                    if not event.alternatives:
                        continue
                    text = event.alternatives[0].text
                    
                    logger.info(f"STT Event ({'FINAL' if is_final else 'INTERIM'}): '{text}'")
                    
                    if not text.strip():
                        continue
                    
                    spoken_attr = (participant.attributes or {}).get("spoken_language") or get_participant_language(participant) or "vi"
                    detected_lang = "en" if spoken_attr.lower().startswith("en") else "vi"
                    target_lang = "vi" if detected_lang == "en" else "en"

                    # 1. Pipeline 1: Original Transcript -> Live DataChannel + Backend WS
                    record_payload = {
                        "type": "original_transcript",
                        "participant_identity": participant.identity,
                        "participant_name": participant.name or participant.identity,
                        "original_text": text,
                        "language": detected_lang,
                        "to_language": target_lang,
                        "is_final": is_final,
                        "source": "agent",
                    }
                    logger.info(f"Publishing record via DataChannel (topic=records): {record_payload}")
                    await publish_room_record(ctx, record_payload, topic="records")

                    # 2. Pipeline 2: Fast Bilingual Translation (vi <-> en)
                    if is_final:
                        asyncio.create_task(
                            process_translation(state, text, participant, target_lang, detected_lang)
                        )
        except Exception as e:
            logger.error(f"Error in stt_stream processing for {participant.identity}: {e}", exc_info=True)


    handled_track_sids: Set[str] = set()

    @ctx.room.on("track_subscribed")
    def on_track_subscribed(track: rtc.Track, publication: rtc.TrackPublication, participant: rtc.RemoteParticipant):
        # Strictly ignore audio tracks from any agent or TTS track to prevent feedback loops
        if (
            participant.identity.startswith("agent-")
            or "agent" in participant.identity.lower()
            or getattr(participant, "kind", None) == rtc.ParticipantKind.PARTICIPANT_KIND_AGENT
        ):
            logger.info(f"Ignoring audio from agent participant: {participant.identity}")
            return

        if publication and publication.name and (publication.name.startswith("tts_") or "tts" in publication.name.lower()):
            logger.info(f"Ignoring TTS publication track: {publication.name}")
            return

        if track.kind == rtc.TrackKind.KIND_AUDIO:
            track_sid = getattr(track, "sid", None) or getattr(publication, "sid", None) or f"{participant.identity}_audio"
            if track_sid in handled_track_sids:
                return
            handled_track_sids.add(track_sid)

            logger.info(f"Subscribed to audio track from {participant.identity} (initially muted={getattr(track, 'muted', False)})")
            
            try:
                @track.on("muted")
                def _on_track_muted():
                    logger.warning(f"⚠️ Audio track from {participant.identity} is now MUTED!")

                @track.on("unmuted")
                def _on_track_unmuted():
                    logger.info(f"🔊 Audio track from {participant.identity} is now UNMUTED! Voice streaming active.")
            except Exception:
                pass

            # Initial setup of prefs if they have any
            attrs = participant.attributes
            if attrs:
                enabled = attrs.get("translation_enabled") == "true"
                source = attrs.get("translation_source", "")
                state.participant_prefs[participant.identity] = {
                    "translation_enabled": enabled,
                    "translation_source": source
                }
                
            asyncio.create_task(handle_track(track, participant))

    for p in ctx.room.remote_participants.values():
        for pub in p.track_publications.values():
            if pub.track and pub.track.kind == rtc.TrackKind.KIND_AUDIO:
                on_track_subscribed(pub.track, pub, p)

if __name__ == "__main__":
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint))
