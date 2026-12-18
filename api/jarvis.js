import OpenAI from 'openai';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!process.env.OPENAI_API_KEY || !process.env.OPENAI_MODEL) {
    return res.status(503).json({ error: 'AI backend is not configured yet.' });
  }

  try {
    const { message, telemetry = {}, history = [] } = req.body || {};
    if (typeof message !== 'string' || !message.trim() || message.length > 1200) {
      return res.status(400).json({ error: 'Enter a message under 1,200 characters.' });
    }

    const safeTelemetry = {
      front: telemetry.front ?? null,
      left: telemetry.left ?? null,
      right: telemetry.right ?? null,
      battery: telemetry.battery ?? null,
      mode: telemetry.mode ?? 'UNKNOWN',
      moving: telemetry.moving ?? false,
      line: telemetry.line ?? 'UNKNOWN',
      obstacle: telemetry.obstacle ?? 'UNKNOWN',
      bluetoothConnected: Boolean(telemetry.bluetoothConnected),
      dataSource: telemetry.dataSource === 'live-device' ? 'live-device' : 'demo-simulation',
      updatedAt: telemetry.updatedAt ?? null,
    };

    const safeHistory = Array.isArray(history)
      ? history
          .filter((item) => ['user', 'assistant'].includes(item?.role) && typeof item?.content === 'string')
          .slice(-8)
          .map(({ role, content }) => ({ role, content: content.slice(0, 1200) }))
      : [];

    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const response = await client.responses.create({
      model: process.env.OPENAI_MODEL,
      instructions: `You are JARVIS, a concise and friendly voice assistant for the NEXUS-X student robotics prototype.
Use the supplied vehicle telemetry as the only source of live vehicle facts. The telemetry dataSource field says whether readings are live hardware or demo simulation; clearly distinguish these when relevant. Never invent measurements or claim an area is completely clear from a few ultrasonic readings. Explain uncertainty. You are not the motor controller: do not produce arbitrary motor speeds, low-level actuator instructions, or claims that a safety action has happened. The local Arduino firmware controls movement and emergency stop. If asked to stop, tell the operator to use the dedicated local Emergency Stop control. Keep spoken answers short, plain-language, and suitable for text-to-speech.`,
      input: [
        ...safeHistory,
        {
          role: 'user',
          content: `Current vehicle telemetry (JSON): ${JSON.stringify(safeTelemetry)}\n\nQuestion: ${message.trim()}`,
        },
      ],
    });

    return res.status(200).json({ reply: response.output_text || 'I could not form a response just now.' });
  } catch (error) {
    console.error('JARVIS API error:', error?.message || error);
    return res.status(500).json({ error: 'JARVIS could not reach the AI service. Please try again.' });
  }
}
