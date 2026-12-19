-- Migration 002: Upgrade existing default web_speech TTS installs to built-in Kokoro-82M neural TTS
UPDATE app_settings
SET tts_provider = 'builtin_kokoro',
    tts_voice_id = CASE WHEN tts_voice_id = 'default' OR tts_voice_id = '' THEN 'af_bella' ELSE tts_voice_id END
WHERE id = 1 AND tts_provider = 'web_speech';
