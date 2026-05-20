/**
 * Decodes base64 16-bit signed linear PCM audio data (at 24kHz) into a browser-playable AudioBuffer.
 * This utilizes browser Web Audio API capabilities.
 */
export async function decodePCMToBase64(base64Data: string, sampleRate: number = 24000): Promise<AudioBuffer> {
  const binaryString = window.atob(base64Data);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }

  // 16-bit signed PCM implies 2 bytes per sample
  const numSamples = Math.floor(len / 2);
  const floatData = new Float32Array(numSamples);
  const dataView = new DataView(bytes.buffer);

  for (let i = 0; i < numSamples; i++) {
    // Read 16-bit signed short integer, little endian
    const intSample = dataView.getInt16(i * 2, true);
    // Normalize signed 16-bit raw PCM value (-32768 to 32767) to a standard float (-1.0 to 1.0)
    floatData[i] = intSample / 32768.0;
  }

  // Generate standard AudioBuffer with 1 mono channel
  const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
  const tempCtx = new AudioContextClass();
  const audioBuffer = tempCtx.createBuffer(1, numSamples, sampleRate);
  audioBuffer.getChannelData(0).set(floatData);
  
  // Close the temp context immediately to avoid wasting resource handles
  await tempCtx.close();
  
  return audioBuffer;
}

/**
 * Estimates the duration of a speaking script in seconds.
 * Average reading speed for clear broadcasters is around 130-150 words per minute.
 */
export function estimateSpeechDuration(text: string): number {
  if (!text) return 0;
  const wordCount = text.trim().split(/\s+/).length;
  // Let's assume 140 words per minute
  return Math.ceil((wordCount / 140) * 60);
}

/**
 * Generates text for transitions depending on types.
 */
export function generateTransitionScript(
  type: "intro" | "interlude" | "outro",
  options: {
    titles?: string[];
    voices?: string[];
    currentTitle?: string;
    nextTitle?: string;
    nextSource?: string;
    personaName?: string;
  }
): string {
  const persona = options.personaName || "companion";
  
  if (type === "intro") {
    const titlesText = options.titles && options.titles.length > 0
      ? `Today we have ${options.titles.length} news summary segment${options.titles.length > 1 ? 's' : ''} lined up: ${options.titles.slice(0, 3).join(", and ")}.`
      : "Your commuter news feeds are loaded and ready.";

    switch (persona) {
      case "anchor":
        return `Good morning and welcome to your morning news anchor briefing! Let's get right into the stories. ${titlesText}. First up, let's start with our opening headline.`;
      case "podcaster":
        return `Hey there, thanks for joining. Let's dive into some stories together on your commute today. ${titlesText}. Let's get started with our first article.`;
      case "analyst":
        return `Initializing news brief compile segment dashboard. ${titlesText}. We begin our high-level summaries with our primary analytical focus.`;
      case "companion":
      default:
        return `Hello friend, I hope you are having a wonderful, peaceful day. Let's make your commute beautiful with some news updates. ${titlesText}. I will start with this first piece of news.`;
    }
  }

  if (type === "interlude") {
    const nextTitlePhrase = options.nextTitle 
      ? `from ${options.nextSource || 'the news desk'}, we have an article titled: ${options.nextTitle}`
      : "our next news summary story";

    switch (persona) {
      case "anchor":
        return `Excellent report. Next up, turning our attention to science and innovation, ${nextTitlePhrase}. Let's hear the details.`;
      case "podcaster":
        return `That's quite an interesting perspective. Moving on, here is ${nextTitlePhrase}. Check it out.`;
      case "analyst":
        return `Completed previous story brief segment. Relaying focus shift. Next up, ${nextTitlePhrase}. Here's why it's making structural headlines.`;
      case "companion":
      default:
        return `That was an interesting article. Next up, from our list, I want to read you this piece ${nextTitlePhrase}. Let's take a look.`;
    }
  }

  // Outro
  switch (persona) {
    case "anchor":
      return "And that is a wrap on today's news deck! Drive safe, stay alert, and have a stellar day!";
    case "podcaster":
      return "Alright, that is our playlist. Hopefully that gives you some positive food for thought on your drive today. Take it easy and see you next time.";
    case "analyst":
      return "Our daily commute analysis summaries are now complete. Powering down news dashboard feeds. Have an efficient and productive day.";
    case "companion":
    default:
      return "That completes all of our stories for today's trip. I hope you felt comfortable and relaxed. Drive safely, take care, and have an absolutely beautiful day.";
  }
}
