import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Crucial: body parser with high payload limits (for long text inputs)
  app.use(express.json({ limit: '10mb' }));

  // API Route 1: Retrieve news content from provided URL & clean it up using Gemini
  app.post("/api/extract", async (req: express.Request, res: express.Response) => {
    try {
      const { url } = req.body;
      if (!url) {
        return res.status(400).json({ error: "URL is required" });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is not configured in settings." });
      }

      let html = "";
      try {
        const response = await fetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
          }
        });
        if (!response.ok) {
          throw new Error(`Status code ${response.status}`);
        }
        html = await response.text();
      } catch (fetchErr: any) {
        return res.status(400).json({
          error: `Could not reach website directly: ${fetchErr.message}. You can still paste the text and title manually below!`
        });
      }

      // Truncate to avoid excessive pricing/tokens but keep standard page sizes
      const truncatedHtml = html.substring(0, 150000);

      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });

      const extractionPrompt = `
You are an expert article extractor.
Read the following HTML content of a webpage and extract:
1. Title/Heading of the news article (creative, clear headline).
2. The core news publisher or site name (e.g., TechCrunch, BBC, NYTimes, Bloomberg, Medium).
3. The clean article body text (strictly relevant paragraphs of the news story, removing navigation menus, links, cookie prompts, ads, and footers).

Format your output strictly as a JSON object with these exact keys:
{
  "title": "...",
  "source": "...",
  "content": "..."
}

HTML Content:
${truncatedHtml}
`;

      const result = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: extractionPrompt,
        config: {
          responseMimeType: "application/json",
        }
      });

      const parsed = JSON.parse(result.text || "{}");
      res.json(parsed);

    } catch (err: any) {
      console.error("Error in URL extraction:", err);
      res.status(500).json({ error: err.message || "An unexpected error occurred during page extraction." });
    }
  });

  // API Route 2: Summarize news article into a script specifically structured for speech
  app.post("/api/summarize", async (req: express.Request, res: express.Response) => {
    try {
      const { title, content, length, persona, focusAngle, source } = req.body;
      
      if (!content) {
        return res.status(400).json({ error: "Article content is required for summarization." });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is not configured in settings." });
      }

      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });

      let lengthInstruction = "";
      if (length === "quick") {
        lengthInstruction = "Keep the script brief, around 100 to 150 words (perfect for a fast 45-second news update).";
      } else if (length === "detailed") {
        lengthInstruction = "Provide a comprehensive narrating script, around 450 to 550 words (approx. 2.5 to 3 minutes of speaking time), detailing complex context, backstory, or figures.";
      } else {
        lengthInstruction = "Keep the script standard, around 250 to 320 words (approx. 1.5 minutes of speaking time), balancing depth and size.";
      }

      let personaInstruction = "";
      switch (persona) {
        case "anchor":
          personaInstruction = "Tone: Energetic Morning Radio Host. Highly engaging, enthusiastic hooks, fast paced, professional, and clear. E.g., 'Welcome back! Today's top story is...'";
          break;
        case "podcaster":
          personaInstruction = "Tone: Casual Deep-Dive Podcaster. Relaxed, conversational, editorialized, friendly, reflective, conversational. E.g., 'Hey there, welcome. Today, we're taking a closer look at...'";
          break;
        case "analyst":
          personaInstruction = "Tone: Sharp Tech/Business Analyst. Direct, numbers-focused, objective, emphasizing market trends, strategy, and strategic context. E.g., 'Our core analysis today examines the critical moves in...'";
          break;
        case "companion":
          personaInstruction = "Tone: Peaceful Cozy Companion. Warm, calm, reassuring, highly comforting, leisurely speaking speed, supportive. E.g., 'Hello friend. I hope you're staying safe and warm. Let's talk about...'";
          break;
        default:
          personaInstruction = "Tone: Warm Professional Presenter. Balanced, informative, friendly, and engaging.";
      }

      let focusInstruction = "";
      if (focusAngle === "implications") {
        focusInstruction = "Focus heavily on why this matters (future impact, consumer choices, and ultimate outcomes) in clear written Turkish.";
      } else if (focusAngle === "layman") {
        focusInstruction = "Focus on breaking down intricate concepts, acronyms, and industry jargon into extremely simple explanations in Turkish.";
      } else {
        focusInstruction = "Focus on presenting all core dates, facts, quotes, and event summaries in a balanced manner in Turkish.";
      }

      const prompt = `
You are a highly experienced professional broadcaster and podcast scriptwriter.
Rewrite the provided news article into a natural, spoken-style script optimized for text-to-speech.
CRITICAL: The script MUST be written entirely in the Turkish language (Türkçe) so it can be spoken in Turkish.

Article Details:
- Title: ${title || "Untitled News Event"}
- News Publisher / Source Name: ${source || "Unknown Publisher"}
- Content:
${content}

Strict Production Rules (CRITICAL):
1. Write the script entirely in TURKISH (Türkçe). Translate any English articles or sources naturally into fluent, standard Turkish broadcaster style.
2. ${lengthInstruction}
3. ${personaInstruction}
4. ${focusInstruction}
5. Write purely in spoken conversational Turkish sentences. 
6. DO NOT include any structural markers, Markdown headers, asterisks, bold/italic text formatters, bullet points, numbers in lists, or brackets. (No '**', no '#', no '-', no '[pause]'). The text should only contain spoken words with standard punctuation (periods, commas, question marks).
7. Convert acronyms to easy-to-say pronunciations in Turkish, spell out percentages as "yüzde ...", and numbers as words in Turkish where appropriate to sound smoother.
8. Open by introducing the headline title and the publisher organically in the flow in Turkish.
9. Output ONLY the words to be spoken. Do not write labels like "Narrator:" or bracketed audio directions.

Generate only the spoken summary script in Turkish below:
`;

      const result = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
      });

      const summaryText = result.text || "";
      res.json({ summaryText: summaryText.trim() });

    } catch (err: any) {
      console.error("Error in summarization:", err);
      res.status(500).json({ error: err.message || "An unexpected error occurred during summarization." });
    }
  });

  // API Route 3: Generate Speech Audio using modern gemini-3.1-flash-tts-preview
  app.post("/api/tts", async (req: express.Request, res: express.Response) => {
    try {
      const { text, voiceName } = req.body;
      if (!text) {
        return res.status(400).json({ error: "Text is required for TTS playback synthesis." });
      }

      const selectedVoice = voiceName || 'Zephyr'; // Puck, Charon, Kore, Fenrir, Zephyr

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is not configured in settings." });
      }

      // Initialize GoogleGenAI client
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });

      // Call TTS model
      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-tts-preview",
        contents: [{ parts: [{ text: text }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedVoice },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        return res.status(500).json({ error: "No synthesis audio data returned from the Gemini Speech API. Ensure content length is reasonable." });
      }

      res.json({ audioBase64: base64Audio });

    } catch (err: any) {
      console.error("Error in audio speech synthesis:", err);
      res.status(500).json({ error: err.message || "Speech synthesis failed. Please try again with shorter text segments." });
    }
  });

  // Serve static assets and handle client rendering
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: express.Request, res: express.Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Commute server listening on http://localhost:${PORT}`);
  });
}

startServer();
