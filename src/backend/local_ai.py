import asyncio
import io
import re
import edge_tts
import av
import numpy as np
import concurrent.futures
from typing import Optional, Union, List
from livekit import rtc
from livekit.agents import stt
from faster_whisper import WhisperModel

import os

_global_whisper_model = None
_global_vad = None
_stt_executor = concurrent.futures.ThreadPoolExecutor(max_workers=4, thread_name_prefix="stt_worker")

def preload_models():
    """Load models in a separate thread to avoid blocking event loop"""
    global _global_whisper_model, _global_vad
    model_size = os.getenv("WHISPER_MODEL_SIZE", "small")
    cpu_threads = int(os.getenv("WHISPER_CPU_THREADS", "6"))
    if _global_whisper_model is None:
        _global_whisper_model = WhisperModel(model_size, device="cpu", compute_type="int8", cpu_threads=cpu_threads)
    if _global_vad is None:
        from livekit.plugins import silero
        _global_vad = silero.VAD.load(
            min_speech_duration=0.05,
            min_silence_duration=0.45,
            activation_threshold=0.28,
            prefix_padding_duration=0.5,
        )

def get_vad():
    global _global_vad
    if _global_vad is None:
        preload_models()
    return _global_vad

class FasterWhisperSTT(stt.STT):
    def __init__(self, model_size: Optional[str] = None, language: Optional[str] = "vi"):
        super().__init__(capabilities=stt.STTCapabilities(streaming=False, interim_results=False))
        self._language = language or "vi"
        self._initial_prompt = "Cuộc họp trực tuyến bằng tiếng Việt, trao đổi công việc và thảo luận."
        
        target_model = model_size or os.getenv("WHISPER_MODEL_SIZE", "small")
        cpu_threads = int(os.getenv("WHISPER_CPU_THREADS", "6"))
        global _global_whisper_model
        if _global_whisper_model is None:
            _global_whisper_model = WhisperModel(target_model, device="cpu", compute_type="int8", cpu_threads=cpu_threads)
        self._model = _global_whisper_model

    async def _recognize_impl(
        self,
        buffer,
        *,
        language: Optional[str] = None,
        conn_options = None,
    ) -> stt.SpeechEvent:
        if isinstance(buffer, list):
            frames = buffer
        else:
            frames = [buffer]
            
        if not frames:
            # Handle empty buffer
            return stt.SpeechEvent(
                type=stt.SpeechEventType.FINAL_TRANSCRIPT,
                alternatives=[stt.SpeechData(text="", language=language or self._language or "vi", confidence=0.0)]
            )
            
        input_rate = frames[0].sample_rate
        resampler = rtc.AudioResampler(input_rate, 16000, num_channels=1)
        resampled_frames = []
        for f in frames:
            resampled_frames.extend(resampler.push(f))
        resampled_frames.extend(resampler.flush())
        
        audio_data = b"".join(f.data for f in resampled_frames)
        pcm_s16 = np.frombuffer(audio_data, dtype=np.int16)
        audio_float32 = pcm_s16.astype(np.float32) / 32768.0

        lang_code = (
            language
            if isinstance(language, str) and language in ("vi", "en")
            else (
                self._language
                if isinstance(self._language, str) and self._language in ("vi", "en")
                else "vi"
            )
        )
        
        import logging
        logger = logging.getLogger("local-ai")
        
        # Run transcription in a thread to not block event loop
        loop = asyncio.get_event_loop()
        def transcribe():
            dur_sec = len(audio_float32) / 16000.0
            rms = float(np.sqrt(np.mean(audio_float32**2))) if len(audio_float32) > 0 else 0.0
            peak = float(np.max(np.abs(audio_float32))) if len(audio_float32) > 0 else 0.0
            if rms < 0.00002 or dur_sec < 0.25 or peak < 0.00008:
                logger.info(f"Audio energy too low (RMS={rms:.5f}, peak={peak:.5f}, dur={dur_sec:.2f}s), skipping silence.")
                return "", lang_code

            # Normalize audio with max 80.0x gain to properly amplify quiet laptop mics
            gain = min(0.85 / peak, 80.0) if peak > 0 else 1.0
            normalized_audio = np.clip(audio_float32 * gain, -1.0, 1.0)

            # Recognize using requested language (vi or en)
            detected = lang_code if lang_code in ("vi", "en") else "vi"
            prompt_text = (
                "Online business meeting discussion in English."
                if detected == "en"
                else self._initial_prompt
            )
            try:
                logger.info(f"STT processing ({detected}): dur={dur_sec:.2f}s, RMS={rms:.5f}, peak={peak:.5f}, gain={gain:.1f}x")
                segments, info = self._model.transcribe(
                    normalized_audio,
                    beam_size=1,
                    best_of=1,
                    temperature=0.0,
                    language=detected,
                    task="transcribe",
                    without_timestamps=True,
                    condition_on_previous_text=False,
                    vad_filter=False,
                    no_speech_threshold=0.60,
                    log_prob_threshold=-1.0,
                    compression_ratio_threshold=2.4,
                    initial_prompt=prompt_text
                )

                raw_segments = []
                for segment in segments:
                    no_speech = getattr(segment, "no_speech_prob", 0.0)
                    avg_logprob = getattr(segment, "avg_logprob", 0.0)
                    logger.info(f"Whisper raw segment: text='{segment.text}', no_speech_prob={no_speech:.4f}, avg_logprob={avg_logprob:.4f}")
                    if no_speech > 0.68 or (no_speech > 0.45 and avg_logprob < -0.75):
                        logger.info(f"Skipped high no_speech_prob segment ({no_speech:.2f}, logprob={avg_logprob:.2f}): '{segment.text}'")
                        continue
                    raw_segments.append(segment.text)
                res = " ".join(raw_segments).strip()
            except Exception as e:
                logger.error(f"Error in transcribe: {e}", exc_info=True)
                return "", detected

            if not res:
                logger.info("Transcribe returned empty text")
                return "", detected

            # Clean out common Whisper hallucinated promo sentences in Vietnamese
            promo_patterns = [
                r'hãy subscribe[^\.\!\?]*[\.\!\?]?',
                r'đăng ký kênh[^\.\!\?]*[\.\!\?]?',
                r'để không bỏ lỡ[^\.\!\?]*[\.\!\?]?',
                r'like và chia sẻ[^\.\!\?]*[\.\!\?]?',
                r'chúc các bạn xem video[^\.\!\?]*[\.\!\?]?',
                r'cảm ơn các bạn đã đón[^\.\!\?]*[\.\!\?]?',
                r'cảm ơn các bạn đã theo dõi[^\.\!\?]*[\.\!\?]?',
                r'ghiền mì gõ[^\.\!\?]*[\.\!\?]?',
                r'la la school[^\.\!\?]*[\.\!\?]?',
                r'subtitles by[^\.\!\?]*[\.\!\?]?',
                r'thank you for watching[^\.\!\?]*[\.\!\?]?',
            ]
            for p in promo_patterns:
                res = re.sub(p, '', res, flags=re.IGNORECASE)
            res = re.sub(r'\s+', ' ', res).strip()
            if not res:
                return "", detected

            # 1. Script filter: discard any CJK, Cyrillic, Arabic scripts immediately
            if re.search(r'[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff]', res):
                logger.info(f"Discarded non-Latin/Vietnamese script: '{res}'")
                return "", detected

            # 2. Filter out single characters or lone punctuation
            cleaned = re.sub(r'[^\w\s]', '', res).strip()
            if len(cleaned) <= 1:
                logger.info(f"Suppressed single char / punctuation: '{res}'")
                return "", detected

            # 3. Hallucination filter for YouTube / silence artifacts
            hallucinations = [
                "hãy subscribe",
                "ghiền mì gõ",
                "subscribe",
                "cảm ơn các bạn đã theo dõi",
                "cảm ơn các bạn đã đón",
                "đón tìm thấy video",
                "chúc các bạn xem video",
                "thank you for watching",
                "thanks for watching",
                "thank you very much",
                "subtitles by",
                "see you next time",
                "see you in the next",
                "see you again",
                "oh god damn",
                "oh my god",
                "like và chia sẻ",
                "đăng ký kênh",
                "hẹn gặp lại các bạn",
            ]
            lower_res = res.lower().strip()
            clean_token = re.sub(r'[^\w\s]', '', lower_res).strip()
            if any(h in lower_res for h in hallucinations) or clean_token in [
                "thank you", "good day", "you", "bye", "cảm ơn các bạn", "cảm ơn"
            ]:
                if rms < 0.0005:
                    logger.info(f"Suppressed silence hallucination: '{res}' (RMS={rms:.5f})")
                    return "", detected

            logger.info(f"Transcribe thread finished (detected={detected}): '{res}'")
            return res, detected
            
        text, detected_lang = await loop.run_in_executor(_stt_executor, transcribe)
        logger.info(f"Transcribe executor returned: text='{text}', lang='{detected_lang}'")

        return stt.SpeechEvent(
            type=stt.SpeechEventType.FINAL_TRANSCRIPT,
            alternatives=[
                stt.SpeechData(
                    text=text,
                    language=detected_lang,
                    confidence=1.0
                )
            ]
        )


import asyncio
from collections import deque
from typing import Optional, Any, AsyncIterable
from livekit import rtc
from livekit.agents import utils
from livekit.agents.vad import VAD, VADEventType
from livekit.agents.stt import STT, RecognizeStream, SpeechEvent, SpeechEventType, STTCapabilities
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS, APIConnectOptions, NotGivenOr, NOT_GIVEN

class RealtimeStreamAdapterWrapper(RecognizeStream):
    def __init__(
        self,
        stt: STT,
        *,
        vad: VAD,
        wrapped_stt: STT,
        language: NotGivenOr[str],
        conn_options: APIConnectOptions,
    ) -> None:
        super().__init__(stt=stt, conn_options=conn_options)
        self._vad = vad
        self._wrapped_stt = wrapped_stt
        self._wrapped_stt_conn_options = conn_options
        self._language = language
        self._speech_buffer = []
        self._pre_buffer = deque(maxlen=25)  # ~500ms pre-speech audio buffer to preserve initial syllables
        self._is_speaking = False
        self._latest_interim = ""
        self._stt_lock = asyncio.Lock()

    async def _metrics_monitor_task(self, event_aiter: AsyncIterable[SpeechEvent]) -> None:
        async for _ in event_aiter:
            pass

    async def _run(self) -> None:
        vad_stream = self._vad.stream()

        async def _forward_input() -> None:
            """forward input to vad (with AGC boost for quiet laptop mics) and accumulate speech buffer"""
            async for input in self._input_ch:
                if isinstance(input, self._FlushSentinel):
                    vad_stream.flush()
                    continue

                vad_frame = input
                try:
                    pcm = np.frombuffer(input.data, dtype=np.int16)
                    if len(pcm) > 0:
                        peak = int(np.max(np.abs(pcm)))
                        if peak > 100 and peak < 6000:
                            gain = min(6000.0 / float(peak), 3.5)
                            boosted = np.clip(pcm.astype(np.float32) * gain, -32767.0, 32767.0).astype(np.int16)
                            vad_frame = rtc.AudioFrame(
                                data=boosted.tobytes(),
                                sample_rate=input.sample_rate,
                                num_channels=input.num_channels,
                                samples_per_channel=input.samples_per_channel,
                            )
                except Exception:
                    pass

                vad_stream.push_frame(vad_frame)
                
                if self._is_speaking:
                    self._speech_buffer.append(input)
                else:
                    self._pre_buffer.append(input)

            vad_stream.end_input()

        async def _recognize_interim_loop() -> None:
            """Periodic fast interim transcription to stream partial text immediately"""
            import logging
            interim_logger = logging.getLogger("local-ai.interim")
            while True:
                await asyncio.sleep(0.60)
                if not self._is_speaking or not self._speech_buffer:
                    continue

                if self._stt_lock.locked():
                    continue

                total_samples = sum(f.samples_per_channel for f in self._speech_buffer)
                sample_rate = self._speech_buffer[0].sample_rate if self._speech_buffer else 16000
                dur_sec = total_samples / float(sample_rate) if sample_rate > 0 else 0
                if dur_sec < 1.0:
                    continue

                # 1. Check 5-second forced segmentation cap (prevents audio buffer bloat on long speech)
                active_lang = (
                    self._language
                    if isinstance(self._language, str) and self._language in ("vi", "en")
                    else getattr(self._wrapped_stt, "_language", "vi")
                )
                if dur_sec >= 5.0:
                    async with self._stt_lock:
                        try:
                            frames_to_finalize = list(self._speech_buffer)
                            merged = utils.merge_frames(frames_to_finalize)
                            t_event = await self._wrapped_stt.recognize(
                                buffer=merged,
                                language=active_lang,
                                conn_options=self._wrapped_stt_conn_options,
                            )
                            if t_event.alternatives and t_event.alternatives[0].text.strip():
                                interim_logger.info(f"5s cap finalized: '{t_event.alternatives[0].text}'")
                                self._event_ch.send_nowait(
                                    SpeechEvent(
                                        type=SpeechEventType.FINAL_TRANSCRIPT,
                                        alternatives=[t_event.alternatives[0]],
                                    )
                                )
                            # Keep last 300ms overlap to ensure phoneme continuity for next segment
                            keep_samples = int(sample_rate * 0.3)
                            trimmed = []
                            acc = 0
                            for f in reversed(self._speech_buffer):
                                trimmed.insert(0, f)
                                acc += f.samples_per_channel
                                if acc >= keep_samples:
                                    break
                            self._speech_buffer = trimmed
                            self._latest_interim = ""
                        except Exception as e:
                            interim_logger.error(f"Error in 5s cap finalization: {e}", exc_info=True)
                    continue

                # 2. Normal interim update: stream partial text to UI
                async with self._stt_lock:
                    try:
                        frames_to_use = list(self._speech_buffer)
                        merged = utils.merge_frames(frames_to_use)
                        t_event = await self._wrapped_stt.recognize(
                            buffer=merged,
                            language=active_lang,
                            conn_options=self._wrapped_stt_conn_options,
                        )
                        if t_event.alternatives and t_event.alternatives[0].text.strip():
                            text = t_event.alternatives[0].text.strip()
                            if text != self._latest_interim:
                                self._latest_interim = text
                                self._event_ch.send_nowait(
                                    SpeechEvent(
                                        type=SpeechEventType.INTERIM_TRANSCRIPT,
                                        alternatives=[t_event.alternatives[0]],
                                    )
                                )
                    except Exception as e:
                        interim_logger.error(f"Error recognizing interim speech: {e}", exc_info=True)

        async def _recognize_vad() -> None:
            """recognize speech from vad events"""
            import logging
            vad_logger = logging.getLogger("local-ai.vad")
            async for event in vad_stream:
                if event.type == VADEventType.INFERENCE_DONE:
                    prob = getattr(event, "probability", 0.0)
                    if prob > 0.15:
                        vad_logger.info(f"VAD speech energy detected: prob={prob:.2f}")
                else:
                    vad_logger.info(f"VAD Event received: type={event.type}")

                if event.type == VADEventType.START_OF_SPEECH:
                    self._is_speaking = True
                    # Pre-populate speech buffer with the pre-buffer frames to catch initial syllables
                    self._speech_buffer = list(self._pre_buffer)
                    self._latest_interim = ""
                    self._event_ch.send_nowait(SpeechEvent(SpeechEventType.START_OF_SPEECH))
                elif event.type == VADEventType.END_OF_SPEECH:
                    self._is_speaking = False
                    self._latest_interim = ""
                    self._event_ch.send_nowait(
                        SpeechEvent(
                            type=SpeechEventType.END_OF_SPEECH,
                        )
                    )

                    frames_to_finalize = list(self._speech_buffer)
                    if not frames_to_finalize and event.frames:
                        frames_to_finalize = list(event.frames)
                    self._speech_buffer = []

                    if not frames_to_finalize:
                        continue

                    total_samples = sum(f.samples_per_channel for f in frames_to_finalize)
                    sample_rate = frames_to_finalize[0].sample_rate if frames_to_finalize else 16000
                    dur_sec = total_samples / float(sample_rate) if sample_rate > 0 else 0
                    if dur_sec < 0.20:
                        vad_logger.info(f"Ignoring END_OF_SPEECH: duration {dur_sec:.2f}s is too short")
                        continue

                    async with self._stt_lock:
                        try:
                            active_lang = (
                                self._language
                                if isinstance(self._language, str) and self._language in ("vi", "en")
                                else getattr(self._wrapped_stt, "_language", "vi")
                            )
                            merged_frames = utils.merge_frames(frames_to_finalize)
                            t_event = await self._wrapped_stt.recognize(
                                buffer=merged_frames,
                                language=active_lang,
                                conn_options=self._wrapped_stt_conn_options,
                            )

                            if len(t_event.alternatives) == 0 or not t_event.alternatives[0].text.strip():
                                continue

                            self._event_ch.send_nowait(
                                SpeechEvent(
                                    type=SpeechEventType.FINAL_TRANSCRIPT,
                                    alternatives=[t_event.alternatives[0]],
                                )
                            )
                        except Exception as err:
                            vad_logger.error(f"Error recognizing speech event: {err}", exc_info=True)

        tasks = [
            asyncio.create_task(_forward_input(), name="forward_input"),
            asyncio.create_task(_recognize_vad(), name="recognize_vad"),
            asyncio.create_task(_recognize_interim_loop(), name="recognize_interim"),
        ]
        try:
            await asyncio.gather(*tasks)
        finally:
            await utils.aio.cancel_and_wait(*tasks)
            await vad_stream.aclose()



class RealtimeStreamAdapter(STT):
    def __init__(self, *, stt: STT, vad: VAD) -> None:
        super().__init__(
            capabilities=STTCapabilities(
                streaming=True,
                interim_results=True,  # We support interim now!
                diarization=False,
                keyterms=stt.capabilities.keyterms,
                chat_context=stt.capabilities.chat_context,
            )
        )
        self._vad = vad
        self._stt = stt

    @property
    def wrapped_stt(self) -> STT:
        return self._stt

    @property
    def model(self) -> str:
        return self._stt.model

    @property
    def provider(self) -> str:
        return self._stt.provider

    async def _recognize_impl(
        self,
        buffer: utils.AudioBuffer,
        *,
        language: NotGivenOr[str] = NOT_GIVEN,
        conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS,
    ) -> SpeechEvent:
        return await self._stt.recognize(
            buffer=buffer, language=language, conn_options=conn_options
        )

    def stream(
        self,
        *,
        language: NotGivenOr[str] = NOT_GIVEN,
        conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS,
    ) -> RecognizeStream:
        return RealtimeStreamAdapterWrapper(
            self,
            vad=self._vad,
            wrapped_stt=self._stt,
            language=language,
            conn_options=conn_options,
        )

    async def aclose(self) -> None:
        pass
