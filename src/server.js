
import express from "express";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const app = express();

app.use(express.json());

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "http://localhost:5173");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

if (!process.env.GEMINI_API_KEY) {
  console.error("GEMINI_API_KEY is missing from .env");
  process.exit(1);
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

app.post("/api/chat", async (req, res) => {
  try {
    const { message, language } = req.body;

    if (!message || typeof message !== "string") {
      return res.status(400).json({
        error: "Please enter a question.",
      });
    }

    const response = await ai.models.generateContent({
      model:  "gemini-3.5-flash-lite",
      contents: message,
      config: {
        systemInstruction: `
You are DARM AI, a friendly electricity assistant.

Your responsibilities:
- Explain electricity bills and charges.
- Explain electricity units, voltage, current and power.
- Help users understand energy consumption.
- Explain electricity-saving methods.
- Help calculate appliance energy usage.
- Explain electricity concepts to beginners.

Reply in ${language === "తెలుగు" ? "Telugu" : "English"}.
Use simple language and clear examples.
Never claim to measure real electricity.
Never invent information from an electricity bill.
`,
      },
    });

    res.json({
      reply: response.text || "I could not generate an answer.",
    });

  } catch (error) {
    console.error("Gemini error:", error);

    res.status(500).json({
      error: "Gemini connection failed. Check your API key and try again.",
    });
  }
});

app.listen(3001, () => {
  console.log("DARM AI server running at http://localhost:3001");
});
