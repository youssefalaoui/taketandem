# TakeTandem

**Hate how your voice sounds in recordings? Keep your voice. Change how you say it.**

Paste your script. A robot says a line, you say it back, and you leave with a finished voiceover in your own voice.
Free. It runs in your browser, and your voice never leaves your computer.

![A robot says a line of the script, the person repeats it, and the next line comes by itself](docs/demo.gif)

**[Open it in your browser](https://youssefalaoui.github.io/taketandem/)** (Chrome or Firefox, on a computer)

## Why

Many people dislike the sound of their own recording. When you speak, you also hear your voice through your bones, so the recording sounds thinner than the voice you know.

No tool can change that, and this one does not try to. It helps with the part you *can* change:

- **You sound flat or rushed?** Hear how the line could sound, then see your melody next to it.
- **You need too many takes?** Work on one short line at a time, and redo only that line.
- **Your room is noisy?** The noise is taken out, and so is the silence.
- **Your voice is soft?** The volume is raised and made even, so you do not have to push.

AI voices fix a bad recording by replacing you. This tool keeps you.

## What it does

- **Coaches your own script.** A robot says one line, you repeat it, and your melody is drawn over the example.
- **Gives plain advice**, such as "You were fast. Give the words more time." There is no score, and your accent is yours.
- **Cuts the silence and cleans the room noise.** You can turn both off.
- **Gives you the files:** one WAV with even volume, and captions (SRT) timed to it.

## Two ways to record

- **Automatic:** you hear a line, you say it, and the next line comes when you stop speaking.
- **One line at a time:** you press every button yourself.

## Your privacy

There is no account and no server for your voice. Your script and your recordings stay in your browser.
The only download from another site is the example voice (92 MB, from Hugging Face), one time.

## Run it on your computer

It starts faster this way than online. Download this folder, then:

```
npx serve .
```

No Node.js? `python3 serve.py` does the same, at http://localhost:8765.

## Good to know

- The example voices speak English only.
- In Safari the example voice may not start. Use Chrome or Firefox.
- The first example takes a while, because the voice has to wake up. The next lines are prepared while you speak.
- The advice is about melody and speed. It does not judge pronunciation.
- The cleaning removes noise, not a strong echo.
- A soft voice works, but sit close to the microphone. If you whisper, there is no melody to draw.
- Recordings live in one browser. Save your file before you clear its data.

## Help make it better

This is a first version. Good places to start:

- Make the example voice work in Safari.
- Use the graphics card, so that the voice wakes up faster.
- Add example voices in other languages.
- Tell us where the advice is wrong, with the line you said.

Found a bug? Open an issue with your browser, what you did, and what you saw.
There is no build step: open `app.js` and start reading. The sound code is in `audio.js`. Please run `node --test` before you send a change.

## Made with

[Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), [ONNX Runtime](https://onnxruntime.ai), [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet), [phonemizer.js](https://github.com/xenova/phonemizer.js) and [eSpeak NG](https://github.com/espeak-ng/espeak-ng). See [their licenses](vendor/LICENSES.md).

## License

[GPL 3.0 or later](LICENSE). You can use, change and share it for free. If you share a changed version, share its code too.
What you record is yours.
