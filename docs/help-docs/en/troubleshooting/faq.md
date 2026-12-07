---
description: "Fix missing captions, models that won’t start, failed downloads, browser connection issues, and missing recordings."
---

# FAQ

## Audio {#audio}

### No original text

Play a video with sound. In the new session dialog, choose the playback device you’re using. For app audio, select the app playing the video. If the sound is working but there’s no text, set the source language to the video’s language and select a matching ASR model.

### Wrong audio

Playback-device capture includes everything playing through that device. To capture one app, use app audio. After switching headphones or microphones, end the session, select the new device, and start again.

## Local models {#startup}

### Model unavailable

Open **Model Gateway**, select the downloaded model, and start it. If a runtime is missing, install the loader shown on the model page under **Settings → Performance → Inference engines**. If video memory runs short, try a smaller model or the CPU version of the same loader.

### GPU unavailable

Check the installed runtime in **Performance** and the list of compute devices. Use the [version table](../getting-started/environment#versions) to choose a version for your GPU.

## Downloads {#downloads}

Open **Download Center** and select the failed download. Free up disk space if needed and retry. If a model download stalls, try a different download source on its model page.

## Translation {#translation}

### No translation

If original text appears, open a new session, set output to include the translation, and select a model that supports your language direction. For text without speech, see [Spoken translation](../features/live-translation#speak-translation).

### Wrong translation

Check the original text first. If transcription is wrong, check the audio source and source language. If the transcript is correct, check the target language or switch to a different model for that language direction.

## API errors

For authentication errors, open the service in **Models → Model sources** and check the API key and address. For a custom chat model, check the API format and model ID too. If the request limit is reached, check the provider’s quota.

## Browser captions {#browser}

### No subtitles

To translate existing subtitles, enable a subtitle track. For live captions, allow the browser to connect in the desktop app and reload the video page. When using tab audio in Chrome or Edge, share the video tab and include audio.

### No connection

Open the desktop app before connecting from the extension. If the versions don’t match, download the corresponding extension from the desktop app.

## Records {#records}

### No recording

Open the session in **Records**. Only sessions created with recording enabled have saved audio. If an entire session is missing after moving to another computer, check the data directory under **Settings → Storage**.
