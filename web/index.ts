import { generateText } from "ai";

// Uses Vercel AI Gateway. The AI SDK reads AI_GATEWAY_API_KEY from the environment.
const { text } = await generateText({
  model: "google/gemini-2.5-flash-lite",
  prompt: "Invent a new holiday and describe its traditions.",
});

console.log(text);
