// Voice TTS — OpenAI / ElevenLabs text-to-speech
// POST { text, provider?, voice?, speed? }
// Returns: audio/mpeg binary
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers": "X-Purama-TTS-Provider",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") ?? "";
const ELEVENLABS_API_KEY = Deno.env.get("ELEVENLABS_API_KEY") ?? "";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Unauthorized" }, 401);
    const token = auth.replace("Bearer ", "");
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    const { data: userData, error: userErr } = await userClient.auth.getUser(token);
    if (userErr || !userData?.user) return json({ error: "Unauthorized" }, 401);

    let payload: unknown;
    try {
      payload = await req.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return json({ error: "Invalid request" }, 400);
    }
    const body = payload as Record<string, unknown>;
    if (typeof body.text !== "string") return json({ error: "text required" }, 400);
    const text = body.text.trim();
    if (!text) return json({ error: "text required" }, 400);
    if (text.length > 4000) return json({ error: "Text exceeds 4000 characters; split into complete segments" }, 413);
    const provider = body.provider ?? "openai";
    if (provider !== "openai" && provider !== "elevenlabs") {
      return json({ error: "Unsupported TTS provider" }, 400);
    }
    if (body.voice !== undefined && (typeof body.voice !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(body.voice))) {
      return json({ error: "Invalid voice identifier" }, 400);
    }
    if (body.speed !== undefined && (typeof body.speed !== "number" || !Number.isFinite(body.speed))) {
      return json({ error: "Invalid speech speed" }, 400);
    }
    const requestedSpeed = typeof body.speed === "number" ? body.speed : 1;
    if ((provider === "elevenlabs" && !ELEVENLABS_API_KEY) ||
        (provider === "openai" && !OPENAI_API_KEY)) {
      return json({ error: "Requested TTS provider unavailable" }, 503);
    }

    let audioRes: Response;
    if (provider === "elevenlabs") {
      const voiceId = typeof body.voice === "string" ? body.voice : "21m00Tcm4TlvDq8ikWAM";
      const speed = Math.min(Math.max(requestedSpeed, 0.7), 1.2);
      audioRes = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
        method: "POST",
        signal: AbortSignal.timeout(30_000),
        headers: {
          "xi-api-key": ELEVENLABS_API_KEY,
          "Content-Type": "application/json",
          accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_multilingual_v2",
          voice_settings: { stability: 0.5, similarity_boost: 0.75, speed },
        }),
      });
    } else {
      const voice = typeof body.voice === "string" ? body.voice : "nova";
      const speed = Math.min(Math.max(requestedSpeed, 0.25), 4);
      audioRes = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        signal: AbortSignal.timeout(30_000),
        headers: {
          Authorization: `Bearer ${OPENAI_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "tts-1",
          input: text,
          voice,
          response_format: "mp3",
          speed,
        }),
      });
    }

    if (!audioRes.ok) {
      console.error("[tts]", provider, audioRes.status);
      return json({ error: "TTS failed" }, 502);
    }

    const contentType = audioRes.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "audio/mpeg") return json({ error: "Invalid TTS audio response" }, 502);
    const buf = await audioRes.arrayBuffer();
    if (buf.byteLength === 0) return json({ error: "Empty TTS audio response" }, 502);
    return new Response(buf, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        "X-Purama-TTS-Provider": provider,
      },
    });
  } catch {
    console.error("[voice-tts] request failed");
    return json({ error: "TTS request failed" }, 502);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
