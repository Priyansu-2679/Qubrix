import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { message, language } = req.body;

    if (!message || typeof message !== "string") {
      return res.status(400).json({ error: "Please enter a question." });
    }

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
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

    return res.json({
      reply: response.text || "I could not generate an answer.",
    });
  } catch (error) {
    console.error("Gemini error:", error);
    return res.status(500).json({
      error: "Gemini connection failed. Check your API key and try again.",
    });
  }
}