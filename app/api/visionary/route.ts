import { NextResponse } from "next/server";
import OpenAI from "openai";

type VisionaryTask = "shape" | "palette" | "story" | "texture";

interface VisionaryRequestBody {
  task: VisionaryTask;
  prompt?: string;
  metrics?: Record<string, unknown>;
}

const MODEL_NAME = process.env.OPENAI_VISIONARY_MODEL ?? "gpt-4.1-mini";

let cachedClient: OpenAI | null = null;

const getClient = () => {
  if (!cachedClient) {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("Missing OPENAI_API_KEY");
    }
    cachedClient = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
    });
  }
  return cachedClient;
};

const buildPrompt = (task: VisionaryTask, body: VisionaryRequestBody) => {
  switch (task) {
    case "shape":
      return `
Tu es un·e designer 3D poétique. Décris un modèle STL avec métaphores futuristes.
Contexte JSON:
${JSON.stringify(body.metrics ?? {}, null, 2)}
Donne un objet JSON: {
  "tagline": "...",
  "long": "...",
  "nicknames": ["...", "..."]
}
      `.trim();
    case "palette":
      return `
Tu es une IA coloriste. Génère 5 couleurs hex adaptées à ce thème ou ambiance:
«${body.prompt ?? "Vision futuriste"}»
Réponds JSON: { "colors": ["#12AB34", ...], "context": "..." }
      `.trim();
    case "story":
      return `
Tu es un narrateur SF. Raconte l'origine de cet objet:
${JSON.stringify(body.metrics ?? {}, null, 2)}
Réponds JSON: { "title": "...", "beats": ["...", "..."], "camera": ["...", "..."] }
      `.trim();
    case "texture":
      return `
Tu es artiste matériau. Propose un style de texture procédurale pour: "${body.prompt ?? "texture expérimentale"}".
Réponds JSON: { "styleName": "...", "description": "...", "palette": ["#...."] }
      `.trim();
    default:
      return "Unsupported task";
  }
};

const fallbackResponse = (task: VisionaryTask) => {
  switch (task) {
    case "shape":
      return {
        tagline: "Sculpture numérique aux lignes dynamiques",
        long:
          "Le volume évoque un trophée torsadé, mêlant courbes organiques et pans techniques. Parfait pour illustrer un artefact futuriste.",
        nicknames: ["Artefact Helix", "Drone Muse"],
      };
    case "palette":
      return {
        colors: ["#0F172A", "#38BDF8", "#F472B6", "#FACC15", "#22D3EE"],
        context: "Palette par défaut inspirée d'un thème cyber-nocturne.",
      };
    case "story":
      return {
        title: "Chronique d'un prototype nocturne",
        beats: [
          "Forgé pour cartographier des constellations artificielles.",
          "Activé durant la Nuit de l'Info pour guider les créateurs.",
          "Son cœur lumineux pulse à chaque rotation de caméra.",
        ],
        camera: [
          "Travelling circulaire lent, lumière bleutée rasante.",
          "Zoom progressif sur les arêtes pour révéler les détails gravés.",
        ],
      };
    case "texture":
      return {
        styleName: "Nebula Carbon",
        description:
          "Superposition de fibres sombres et d'éclats irisés, comme un composite spatial.",
        palette: ["#070B34", "#1B9AAA", "#F5B700", "#FF5470"],
      };
    default:
      return {};
  }
};

export async function POST(req: Request) {
  let body: VisionaryRequestBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Body must be valid JSON." },
      { status: 400 }
    );
  }

  if (!body.task) {
    return NextResponse.json(
      { error: "Missing task parameter." },
      { status: 400 }
    );
  }

  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json(fallbackResponse(body.task), { status: 200 });
  }

  try {
    const prompt = buildPrompt(body.task, body);
    const client = getClient();
    const response = await client.responses.create({
      model: MODEL_NAME,
      input: [
        {
          role: "user",
          content: [{ type: "input_text", text: prompt }],
        },
      ],
    });

    const outputText = response.output_text?.trim();
    if (!outputText) {
      throw new Error("Empty response from OpenAI.");
    }

    let parsed;
    try {
      parsed = JSON.parse(outputText);
    } catch {
      parsed = { raw: outputText };
    }

    return NextResponse.json(parsed);
  } catch (error) {
    console.error("Visionary API error:", error);
    return NextResponse.json(fallbackResponse(body.task), { status: 200 });
  }
}


