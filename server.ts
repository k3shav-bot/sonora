import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'node:fs/promises';
import dns from 'node:dns/promises';
import net from 'node:net';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface SpectralSnapshot {
  sampleRate: number;
  rmsDb: number;
  peakDb: number;
  noiseFloorDb: number;
  crestFactorDb: number;
  rolloffHz: number;
  centroidHz: number;
  hum50Db: number;
  hum60Db: number;
  hissRatio: number;
  bandEnergiesDb: {
    sub: number;
    low: number;
    lowMid: number;
    mid: number;
    presence: number;
    brilliance: number;
    air: number;
  };
  sourceLabel?: string;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/analyze-audio', async (req, res) => {
    try {
      const { audioBase64, mimeType, snapshot, userGoal } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        snapshot?: SpectralSnapshot;
        userGoal?: string;
      };

      if (!audioBase64 && !snapshot) {
        return res.status(400).json({
          error: 'Provide either an audio snippet or a spectral measurement snapshot.',
        });
      }

      if (audioBase64 && audioBase64.length > 14 * 1024 * 1024) {
        return res.status(413).json({
          error: 'Audio snippet is too large. Keep live captures under 10 seconds.',
        });
      }

      const ai = createGeminiClient();

      const systemInstruction = `You are a senior mastering and audio restoration engineer inside Sonora, a real-time DSP music enhancer.
Analyze the provided audio clip (when present) and the measured acoustic spectral snapshot.
Diagnose concrete acoustic flaws (broadband hiss, 50/60 Hz mains hum, low-end rumble, bandwidth roll-off from low-bitrate compression, muddiness, harsh sibilance, narrow stereo image, over-compression) and output precise, tasteful mastering DSP settings.
Keep your summary concise (2-3 sentences), specific, and musical—never fabricate fake scoreboards or buzzwords.
Respect every exact numeric parameter range specified in the schema:
- noiseReduction: 0 to 100 (percent broadband suppression; keep conservative 15-45 unless noisy)
- noiseGateThreshold: -80 to -20 (dBFS)
- highPassHz: 20 to 160 (Hz rumble filter)
- deHumMode: "off" | "50hz" | "60hz"
- deHumAmount: 0 to 100
- hissSmooth: 0 to 100 (dynamic high-frequency hiss softener)
- exciterDrive: 0 to 100 (upper harmonic generator for upscaling/bandwidth extension)
- exciterFreq: 2000 to 8000 (Hz crossover where harmonics are generated)
- airBoostDb: 0 to 10 (dB high-shelf air restoration at 12 kHz)
- subHarmonic: 0 to 100 (sub-bass harmonic reconstruction)
- clarityAmount: 0 to 100 (transient/presence restoration)
- eqSub: -8 to 8 (dB at 60 Hz)
- eqWarmth: -8 to 8 (dB at 250 Hz)
- eqMid: -8 to 8 (dB at 1 kHz)
- eqPresence: -8 to 8 (dB at 4 kHz)
- eqAir: -8 to 8 (dB at 12 kHz)
- compThreshold: -36 to 0 (dB)
- compRatio: 1 to 12
- stereoWidth: 50 to 170 (percent, 100 = original)
- outputGainDb: -6 to 6 (dB makeup/trim)
- limiterCeilingDb: -3 to -0.1 (dB)`;

      const metricText = snapshot
        ? `Measured real-time telemetry:
Source: ${snapshot.sourceLabel || 'Audio Input'}
Sample Rate: ${snapshot.sampleRate} Hz
RMS Level: ${snapshot.rmsDb.toFixed(1)} dBFS
Peak Level: ${snapshot.peakDb.toFixed(1)} dBFS
Crest Factor: ${snapshot.crestFactorDb.toFixed(1)} dB
Estimated Noise Floor: ${snapshot.noiseFloorDb.toFixed(1)} dBFS
High-Frequency Roll-off (-24 dB point): ${Math.round(snapshot.rolloffHz)} Hz
Spectral Centroid: ${Math.round(snapshot.centroidHz)} Hz
50 Hz Energy: ${snapshot.hum50Db.toFixed(1)} dB | 60 Hz Energy: ${snapshot.hum60Db.toFixed(1)} dB
High-Band Hiss Ratio: ${(snapshot.hissRatio * 100).toFixed(1)}%
Band Energies (dB): Sub ${snapshot.bandEnergiesDb.sub.toFixed(1)}, Low ${snapshot.bandEnergiesDb.low.toFixed(1)}, Low-Mid ${snapshot.bandEnergiesDb.lowMid.toFixed(1)}, Mid ${snapshot.bandEnergiesDb.mid.toFixed(1)}, Presence ${snapshot.bandEnergiesDb.presence.toFixed(1)}, Brilliance ${snapshot.bandEnergiesDb.brilliance.toFixed(1)}, Air ${snapshot.bandEnergiesDb.air.toFixed(1)}.`
        : 'No telemetry snapshot supplied; rely on the attached audio clip.';

      const goalText = userGoal?.trim()
        ? `User mastering target: "${userGoal.trim()}"`
        : 'User mastering target: Clean, natural, studio-grade clarity with balanced low end, reduced background noise, and open top-end extension.';

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      if (audioBase64 && mimeType) {
        const safeMime = ['audio/wav', 'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg'].includes(
          mimeType.split(';')[0]
        )
          ? mimeType.split(';')[0]
          : 'audio/wav';
        parts.push({
          inlineData: {
            mimeType: safeMime,
            data: audioBase64,
          },
        });
      }

      parts.push({
        text: `${metricText}\n\n${goalText}\n\nReturn the diagnosis, detected issues, concise preset name, and calibrated DSP parameter values.`,
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              presetName: { type: Type.STRING },
              sourceProfile: { type: Type.STRING },
              summary: { type: Type.STRING },
              detectedIssues: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    severity: { type: Type.STRING, enum: ['low', 'moderate', 'high'] },
                    detail: { type: Type.STRING },
                  },
                  required: ['label', 'severity', 'detail'],
                },
              },
              chainNotes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              params: {
                type: Type.OBJECT,
                properties: {
                  noiseReduction: { type: Type.NUMBER },
                  noiseGateThreshold: { type: Type.NUMBER },
                  highPassHz: { type: Type.NUMBER },
                  deHumMode: { type: Type.STRING, enum: ['off', '50hz', '60hz'] },
                  deHumAmount: { type: Type.NUMBER },
                  hissSmooth: { type: Type.NUMBER },
                  exciterDrive: { type: Type.NUMBER },
                  exciterFreq: { type: Type.NUMBER },
                  airBoostDb: { type: Type.NUMBER },
                  subHarmonic: { type: Type.NUMBER },
                  clarityAmount: { type: Type.NUMBER },
                  eqSub: { type: Type.NUMBER },
                  eqWarmth: { type: Type.NUMBER },
                  eqMid: { type: Type.NUMBER },
                  eqPresence: { type: Type.NUMBER },
                  eqAir: { type: Type.NUMBER },
                  compThreshold: { type: Type.NUMBER },
                  compRatio: { type: Type.NUMBER },
                  stereoWidth: { type: Type.NUMBER },
                  outputGainDb: { type: Type.NUMBER },
                  limiterCeilingDb: { type: Type.NUMBER },
                },
                required: [
                  'noiseReduction',
                  'noiseGateThreshold',
                  'highPassHz',
                  'deHumMode',
                  'deHumAmount',
                  'hissSmooth',
                  'exciterDrive',
                  'exciterFreq',
                  'airBoostDb',
                  'subHarmonic',
                  'clarityAmount',
                  'eqSub',
                  'eqWarmth',
                  'eqMid',
                  'eqPresence',
                  'eqAir',
                  'compThreshold',
                  'compRatio',
                  'stereoWidth',
                  'outputGainDb',
                  'limiterCeilingDb',
                ],
              },
            },
            required: ['presetName', 'sourceProfile', 'summary', 'detectedIssues', 'chainNotes', 'params'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        return res.status(502).json({ error: 'Model returned an empty analysis response.' });
      }

      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err: unknown) {
      const error = err as { status?: number; message?: string };
      console.error('AI audio analysis error:', error);
      const status = typeof error?.status === 'number' && error.status >= 400 ? error.status : 500;
      const message = error?.message || 'Failed to analyze audio with AI engineer.';
      res.status(status).json({ error: message });
    }
  });

  // ---------------------------------------------------------------------------
  // SONORA Acoustic Intelligence (SAI) — Semantic AI Director
  // Invoked ONLY on explicit user sound-objective requests (never polled during playback).
  // Does not upload raw audio or microphone streams.
  // ---------------------------------------------------------------------------
  app.post('/api/sai/director', async (req, res) => {
    try {
      const body = req.body as {
        objective?: string;
        enabledSpeakerIds?: string[];
        disabledSpeakerIds?: string[];
        lockedSpeakerIds?: string[];
        globalLocks?: Record<string, boolean>;
        currentSummary?: Record<string, unknown>;
        soundDna?: Record<string, unknown>;
        ratedHistory?: Array<{ objective: string; rating: string }>;
        spectralMetrics?: Record<string, unknown> | null;
      };

      const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
      if (!objective) {
        return res.status(400).json({ error: 'Please describe your desired sound objective.' });
      }
      if (objective.length > 600) {
        return res.status(400).json({ error: 'Sound objective must be under 600 characters.' });
      }

      const ai = createGeminiClient();

      const systemInstruction = `You are the Semantic AI Acoustic Director inside SONORA AI Acoustic Command Center (SONORA Acoustic Intelligence / SAI).
Translate the user's natural-language sound description into a balanced, physically coherent DSP configuration for a 16-speaker virtual cinema engine (SARE 2.0) powered by stereo upmixing (never call stereo upmixing native discrete multichannel audio, and never claim Dolby/DTS/IMAX certification).

Hard rules:
1. NEVER re-enable speakers listed under disabledSpeakerIds.
2. NEVER propose edits to speakers listed under lockedSpeakerIds or global locked domains.
3. NEVER enable creative oscillators/synths (fmCreative, additiveCreative, granularCreative). Only coordinate enhancement modules: subharmonic, harmonicExciter, transient, psychoBass, spatialAmbience, stereoDecorrelation.
4. Coordinate competing goals instead of maximizing every knob:
   - If the user asks for deep bass AND clear vocals, trim upper-bass masking (eqWarmthCutDb between -1.0 and -3.0 dB) and keep vocalStability >= 72.
   - Avoid washed-out reverb; keep reverbMix <= 0.45 for music unless an expansive arena/hall is explicitly requested (still <= 0.60).
   - Keep master headroom conservative (masterTrimDb between -4.5 and 1.0 dB, limiterCeilingDb <= -0.8 dB).
   - If the user asks to use specific speaker groups (e.g., "only front and overhead speakers"), populate speakerFocusGroups accordingly and attenuate non-selected permitted groups gently (or mute them if explicitly requested).
5. Explain your decisions in simple, plain, honest engineering language (2-4 short sentences in explanation[]). NEVER invent confidence percentages or acoustic quality scores.

Valid SpeakerIds: FL, FC, FR, SL1, SR1, SL2, SR2, SL3, SR3, RL, RR, OH_FL, OH_FR, OH_RL, OH_RR, LFE.
Valid SpeakerGroups: front, side, rear, overhead, lfe.
Valid Enhancement SynthIds: subharmonic, harmonicExciter, transient, psychoBass, spatialAmbience, stereoDecorrelation.`;

      const contextPayload = {
        objective,
        enabledSpeakerIds: Array.isArray(body.enabledSpeakerIds) ? body.enabledSpeakerIds.slice(0, 16) : [],
        disabledSpeakerIds: Array.isArray(body.disabledSpeakerIds) ? body.disabledSpeakerIds.slice(0, 16) : [],
        lockedSpeakerIds: Array.isArray(body.lockedSpeakerIds) ? body.lockedSpeakerIds.slice(0, 16) : [],
        globalLocks: body.globalLocks ?? {},
        currentSummary: body.currentSummary ?? {},
        soundDnaPreferences: body.soundDna ?? {},
        recentRatings: Array.isArray(body.ratedHistory) ? body.ratedHistory.slice(0, 8) : [],
        optionalNumericSpectralMetrics: body.spectralMetrics ?? null,
      };

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Generate a validated, conflict-free SONORA Acoustic Intelligence configuration for this request:\n${JSON.stringify(contextPayload)}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Short 2-5 word profile title.' },
              summary: { type: Type.STRING, description: '1-2 sentence plain-language summary of what changed.' },
              explanation: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2-4 concise engineering explanations of how goals were balanced.',
              },
              spatial: {
                type: Type.OBJECT,
                properties: {
                  upmixWidth: { type: Type.NUMBER, description: '0 to 100 %' },
                  externalization: { type: Type.NUMBER, description: '0 to 100 %' },
                  vocalStability: { type: Type.NUMBER, description: '20 to 100 %' },
                  reverbMix: { type: Type.NUMBER, description: '0 to 0.60' },
                  reverbTimeSec: { type: Type.NUMBER, description: '0.2 to 3.6 s' },
                  reflectionStrength: { type: Type.NUMBER, description: '0 to 0.85' },
                  subwooferCrossoverHz: { type: Type.NUMBER, description: '55 to 140 Hz' },
                  lfeGainDb: { type: Type.NUMBER, description: '-9 to +6 dB' },
                  masterTrimDb: { type: Type.NUMBER, description: '-6 to +1.5 dB' },
                },
                required: [
                  'upmixWidth',
                  'externalization',
                  'vocalStability',
                  'reverbMix',
                  'reverbTimeSec',
                  'reflectionStrength',
                  'subwooferCrossoverHz',
                  'lfeGainDb',
                  'masterTrimDb',
                ],
              },
              bass: {
                type: Type.OBJECT,
                properties: {
                  subGainDb: { type: Type.NUMBER, description: '20-45 Hz: -6 to +7 dB' },
                  impactGainDb: { type: Type.NUMBER, description: '45-80 Hz: -6 to +6.5 dB' },
                  punchGainDb: { type: Type.NUMBER, description: '80-150 Hz: -6 to +5 dB' },
                  harmonicDrive: { type: Type.NUMBER, description: '0 to 68 %' },
                },
                required: ['subGainDb', 'impactGainDb', 'punchGainDb', 'harmonicDrive'],
              },
              dsp: {
                type: Type.OBJECT,
                properties: {
                  vocalEnhance: { type: Type.NUMBER, description: '-30 to +65 %' },
                  clarityAmount: { type: Type.NUMBER, description: '0 to 72 %' },
                  airBoostDb: { type: Type.NUMBER, description: '0 to 5.5 dB' },
                  exciterDrive: { type: Type.NUMBER, description: '0 to 55 %' },
                  subHarmonic: { type: Type.NUMBER, description: '0 to 55 %' },
                  outputGainDb: { type: Type.NUMBER, description: '-4 to +2 dB' },
                  limiterCeilingDb: { type: Type.NUMBER, description: '-2.5 to -0.6 dB' },
                  eqWarmthCutDb: { type: Type.NUMBER, description: '-3.5 to 0 dB upper-bass unmasking' },
                },
                required: [
                  'vocalEnhance',
                  'clarityAmount',
                  'airBoostDb',
                  'exciterDrive',
                  'subHarmonic',
                  'outputGainDb',
                  'limiterCeilingDb',
                ],
              },
              speakerFocusGroups: {
                type: Type.ARRAY,
                items: {
                  type: Type.STRING,
                  enum: ['front', 'side', 'rear', 'overhead', 'lfe'],
                },
              },
              speakerPatches: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: {
                      type: Type.STRING,
                      enum: [
                        'FL', 'FC', 'FR',
                        'SL1', 'SR1', 'SL2', 'SR2', 'SL3', 'SR3',
                        'RL', 'RR',
                        'OH_FL', 'OH_FR', 'OH_RL', 'OH_RR',
                        'LFE',
                      ],
                    },
                    gainDb: { type: Type.NUMBER },
                    delayMs: { type: Type.NUMBER },
                    crossoverHz: { type: Type.NUMBER },
                    mute: { type: Type.BOOLEAN },
                  },
                  required: ['id'],
                },
              },
              synthPatches: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: {
                      type: Type.STRING,
                      enum: [
                        'subharmonic',
                        'harmonicExciter',
                        'transient',
                        'psychoBass',
                        'spatialAmbience',
                        'stereoDecorrelation',
                      ],
                    },
                    enabled: { type: Type.BOOLEAN },
                    intensity: { type: Type.NUMBER, description: '0 to 100 percent integer (e.g. 35 means 35%, NOT 0.35)' },
                    dryWet: { type: Type.NUMBER, description: '0 to 100 percent integer (e.g. 25 means 25%, NOT 0.25)' },
                    outputGainDb: { type: Type.NUMBER, description: '-10 to +3 dB' },
                  },
                  required: ['id', 'enabled'],
                },
              },
              useAutoRouting: { type: Type.BOOLEAN },
            },
            required: ['title', 'summary', 'explanation', 'spatial', 'bass', 'dsp'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        return res.status(502).json({ error: 'Gemini returned an empty configuration response.' });
      }
      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err: unknown) {
      const error = err as { status?: number; message?: string };
      console.error('SAI Director error:', error);
      const status = typeof error?.status === 'number' && error.status >= 400 ? error.status : 500;
      const message = error?.message || 'Failed to generate acoustic configuration with Gemini.';
      res.status(status).json({ error: message });
    }
  });

  // ---------------------------------------------------------------------------
  // Direct Music Streaming: Official Audius Open API + Allowlisted Hi-Res Radio
  // Strictly validates IDs, schemes, redirects, and blocks private/metadata IPs.
  // ---------------------------------------------------------------------------
  const AUDIUS_HOSTS = [
    'https://api.audius.co',
    'https://discoveryprovider.audius.co',
    'https://discoveryprovider2.audius.co',
  ];

  const RADIO_STATIONS: Record<
    string,
    {
      id: string;
      name: string;
      genre: string;
      bitrate: string;
      description: string;
      category: 'hindi' | 'global';
      url: string;
    }
  > = {
    'hindi-top100': {
      id: 'hindi-top100',
      name: 'Top 100 India Hits',
      genre: 'Hindi / Bollywood Chart',
      bitrate: '128k AAC',
      description: 'Non-stop trending Hindi & Bollywood top hits.',
      category: 'hindi',
      url: 'https://stream.zeno.fm/a5h7vfret68uv',
    },
    'hindi-big927': {
      id: 'hindi-big927',
      name: 'BIG 92.7 FM · Hindi',
      genre: 'Bollywood Hits / Pop',
      bitrate: '128k MP3',
      description: 'Popular Bollywood film tracks & romantic favorites.',
      category: 'hindi',
      url: 'https://stream.zeno.fm/dbstwo3dvhhtv',
    },
    'hindi-dilse': {
      id: 'hindi-dilse',
      name: 'Bollywood Dil Se',
      genre: 'Romantic / Melodic Hindi',
      bitrate: '128k MP3',
      description: 'Heartfelt romantic Bollywood ballads & modern classics.',
      category: 'hindi',
      url: 'https://stream.zeno.fm/143d7gty24zuv',
    },
    'hindi-2010s': {
      id: 'hindi-2010s',
      name: 'Bollywood 2010s',
      genre: '2010s Hindi / Arijit Era',
      bitrate: '128k MP3',
      description: 'Biggest Bollywood soundtracks of the 2010s.',
      category: 'hindi',
      url: 'https://drive.uber.radio/uber/bollywood2010s/icecast.audio',
    },
    'hindi-gold': {
      id: 'hindi-gold',
      name: 'Hindi Gold Radio',
      genre: 'Evergreen Hindi',
      bitrate: '128k MP3',
      description: 'Timeless evergreen Hindi melodies curated 24/7.',
      category: 'hindi',
      url: 'https://azuracast.vibesounds.in:8010/radio.mp3',
    },
    'hindi-retro90s': {
      id: 'hindi-retro90s',
      name: 'Retro Bollywood 90s',
      genre: '90s Hindi Classics',
      bitrate: '128k MP3',
      description: 'Golden 90s Bollywood hits, duets & soundtracks.',
      category: 'hindi',
      url: 'https://stream.zeno.fm/fdgs82xkzhhvv',
    },
    'hindi-kishore': {
      id: 'hindi-kishore',
      name: 'Kishore Kumar Radio',
      genre: 'Classic Legends',
      bitrate: '128k MP3',
      description: 'Dedicated to Kishore Kumar timeless Hindi vocals.',
      category: 'hindi',
      url: 'https://stream.zeno.fm/0ghtfp8ztm0uv',
    },
    'hindi-60s': {
      id: 'hindi-60s',
      name: '60s Forever Hindi',
      genre: 'Vintage Film / Retro',
      bitrate: '128k MP3',
      description: 'Classic 1960s black-and-white cinema gems.',
      category: 'hindi',
      url: 'https://stream.zeno.fm/btrks671ynhvv',
    },
    'somafm-groovesalad': {
      id: 'somafm-groovesalad',
      name: 'SomaFM · Groove Salad',
      genre: 'Ambient / Downtempo',
      bitrate: '256k MP3',
      description: 'Nicely chilled plate of ambient & downtempo beats.',
      category: 'global',
      url: 'https://ice2.somafm.com/groovesalad-256-mp3',
    },
    'somafm-fluid': {
      id: 'somafm-fluid',
      name: 'SomaFM · Fluid',
      genre: 'Instrumental Hip-Hop / Liquid',
      bitrate: '128k MP3',
      description: 'Instrumental hip-hop, future soul & liquid trap.',
      category: 'global',
      url: 'https://ice2.somafm.com/fluid-128-mp3',
    },
    'somafm-lush': {
      id: 'somafm-lush',
      name: 'SomaFM · Lush',
      genre: 'Vocal Electronic / Mellow',
      bitrate: '128k MP3',
      description: 'Sensuous and mellow female-fronted vocals & electronic.',
      category: 'global',
      url: 'https://ice2.somafm.com/lush-128-mp3',
    },
    'somafm-deepspaceone': {
      id: 'somafm-deepspaceone',
      name: 'SomaFM · Deep Space One',
      genre: 'Deep Ambient / Cinema',
      bitrate: '128k MP3',
      description: 'Deep ambient electronic & experimental space music.',
      category: 'global',
      url: 'https://ice2.somafm.com/deepspaceone-128-mp3',
    },
    'somafm-sonicuniverse': {
      id: 'somafm-sonicuniverse',
      name: 'SomaFM · Sonic Universe',
      genre: 'Nu-Jazz / Avant-Garde',
      bitrate: '256k MP3',
      description: 'Transcending the world of jazz with eclectic cuts.',
      category: 'global',
      url: 'https://ice2.somafm.com/sonicuniverse-256-mp3',
    },
    'somafm-defcon': {
      id: 'somafm-defcon',
      name: 'SomaFM · DEF CON Radio',
      genre: 'Synthwave / Bass / Club',
      bitrate: '256k MP3',
      description: 'High-energy electronic, synthwave & dark bass.',
      category: 'global',
      url: 'https://ice2.somafm.com/defcon-256-mp3',
    },
    'rp-main': {
      id: 'rp-main',
      name: 'Radio Paradise · Main Mix',
      genre: 'Eclectic Hi-Fi Rock / World',
      bitrate: '320k AAC',
      description: 'Audiophile listener-supported eclectic mix.',
      category: 'global',
      url: 'https://stream.radioparadise.com/aac-320',
    },
    'rp-mellow': {
      id: 'rp-mellow',
      name: 'Radio Paradise · Mellow Mix',
      genre: 'Acoustic / Warm Hi-Fi',
      bitrate: '320k AAC',
      description: 'Smooth acoustic, folk, jazz & chill audiophile cuts.',
      category: 'global',
      url: 'https://stream.radioparadise.com/mellow-320',
    },
  };

  function isPrivateOrReservedIp(ip: string): boolean {
    const version = net.isIP(ip);
    if (version === 4) {
      const parts = ip.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
      if (a === 169 && b === 254) return true; // link-local / cloud metadata
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a >= 224) return true; // multicast / reserved
      return false;
    }
    if (version === 6) {
      const lower = ip.toLowerCase();
      if (lower === '::1' || lower === '::') return true;
      if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
      if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
        return true; // link-local
      }
      if (lower.startsWith('::ffff:')) {
        return isPrivateOrReservedIp(lower.slice(7));
      }
      return false;
    }
    return true;
  }

  async function assertPublicHttpsUrl(rawUrl: string): Promise<URL> {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      throw new Error('Only HTTPS upstream audio URLs are permitted.');
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new Error('Blocked non-public host.');
    }
    if (net.isIP(host)) {
      if (isPrivateOrReservedIp(host)) throw new Error('Blocked private IP target.');
      return parsed;
    }
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) throw new Error('Could not resolve upstream host.');
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new Error('Blocked private IP resolution.');
      }
    }
    return parsed;
  }

  async function fetchPublicAudioWithSafeRedirects(
    initialUrl: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    maxRedirects = 4
  ): Promise<Response> {
    let current = initialUrl;
    for (let i = 0; i <= maxRedirects; i++) {
      await assertPublicHttpsUrl(current);
      const upstream = await fetch(current, {
        headers,
        redirect: 'manual',
        signal,
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        if (!loc) throw new Error('Upstream redirect missing Location header.');
        current = new URL(loc, current).toString();
        continue;
      }
      return upstream;
    }
    throw new Error('Too many upstream redirects.');
  }

  function sanitizeHttpsUrl(val: unknown): string | null {
    if (typeof val !== 'string') return null;
    try {
      const u = new URL(val);
      return u.protocol === 'https:' ? u.toString() : null;
    } catch {
      return null;
    }
  }

  interface RawAudiusTrack {
    id?: string;
    title?: string;
    genre?: string;
    mood?: string;
    duration?: number;
    play_count?: number;
    is_streamable?: boolean;
    artwork?: Record<string, unknown>;
    user?: { name?: string; handle?: string };
  }

  function mapAudiusTrack(t: RawAudiusTrack) {
    const id = typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(t.id) ? t.id : null;
    if (!id || t.is_streamable === false) return null;
    const art =
      sanitizeHttpsUrl(t.artwork?.['150x150']) ||
      sanitizeHttpsUrl(t.artwork?.['480x480']) ||
      null;
    return {
      id,
      title: String(t.title || 'Untitled Track').slice(0, 140),
      artist: String(t.user?.name || t.user?.handle || 'Unknown Artist').slice(0, 100),
      genre: String(t.genre || 'Music').slice(0, 60),
      mood: typeof t.mood === 'string' ? t.mood.slice(0, 40) : '',
      duration: typeof t.duration === 'number' && Number.isFinite(t.duration) ? Math.max(0, t.duration) : 0,
      playCount: typeof t.play_count === 'number' && Number.isFinite(t.play_count) ? t.play_count : 0,
      artwork: art,
      streamUrl: `/api/audius/stream/${encodeURIComponent(id)}`,
    };
  }

  async function queryAudiusJson(pathAndQuery: string): Promise<RawAudiusTrack[]> {
    let lastError: unknown = null;
    for (const host of AUDIUS_HOSTS) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      try {
        const res = await fetch(`${host}${pathAndQuery}`, {
          headers: { Accept: 'application/json', 'User-Agent': 'SonoraAudioStudio/1.0' },
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (!res.ok) continue;
        const json = (await res.json()) as { data?: RawAudiusTrack[] };
        if (Array.isArray(json?.data)) return json.data;
      } catch (err) {
        clearTimeout(timeout);
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Audius catalog is temporarily unreachable.');
  }

  app.get('/api/radio/stations', (_req, res) => {
    res.json({
      stations: Object.values(RADIO_STATIONS).map(
        ({ id, name, genre, bitrate, description, category }) => ({
          id,
          name,
          genre,
          bitrate,
          description,
          category,
          streamUrl: `/api/radio/stream/${encodeURIComponent(id)}`,
        })
      ),
    });
  });

  app.get('/api/radio/stream/:stationId', async (req, res) => {
    const stationId = req.params.stationId;
    const station = Object.prototype.hasOwnProperty.call(RADIO_STATIONS, stationId)
      ? RADIO_STATIONS[stationId]
      : null;
    if (!station) {
      return res.status(404).json({ error: 'Unknown radio station.' });
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      const upstream = await fetchPublicAudioWithSafeRedirects(
        station.url,
        { 'User-Agent': 'SonoraAudioStudio/1.0', Accept: 'audio/*,*/*;q=0.8' },
        controller.signal
      );
      if (!upstream.ok || !upstream.body) {
        return res.status(502).json({ error: 'Radio stream is currently offline.' });
      }
      const ctype = upstream.headers.get('content-type') || 'audio/mpeg';
      if (!ctype.startsWith('audio/') && !ctype.includes('octet-stream') && !ctype.includes('ogg')) {
        return res.status(502).json({ error: 'Upstream did not return an audio stream.' });
      }
      res.status(200);
      res.setHeader('Content-Type', ctype);
      res.setHeader('Cache-Control', 'no-store');
      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (!res.headersSent) {
        res.status(502).json({ error: 'Could not connect to radio stream.' });
      }
    }
  });

  app.get('/api/audius/trending', async (req, res) => {
    try {
      const rawGenre = typeof req.query.genre === 'string' ? req.query.genre.trim().slice(0, 40) : '';
      const safeGenre = /^[A-Za-z0-9 &/+-]*$/.test(rawGenre) ? rawGenre : '';
      const params = new URLSearchParams({ app_name: 'Sonora', limit: '24' });
      if (safeGenre && safeGenre.toLowerCase() !== 'all') {
        params.set('genre', safeGenre);
      }
      const data = await queryAudiusJson(`/v1/tracks/trending?${params.toString()}`);
      const tracks = data.map(mapAudiusTrack).filter(Boolean).slice(0, 24);
      res.json({ tracks });
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch trending tracks.',
      });
    }
  });

  app.get('/api/audius/search', async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
      if (!q) {
        return res.json({ tracks: [] });
      }
      const params = new URLSearchParams({
        app_name: 'Sonora',
        query: q,
        limit: '24',
      });
      const data = await queryAudiusJson(`/v1/tracks/search?${params.toString()}`);
      const tracks = data.map(mapAudiusTrack).filter(Boolean).slice(0, 24);
      res.json({ tracks });
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to search Audius tracks.',
      });
    }
  });

  app.get('/api/audius/stream/:trackId', async (req, res) => {
    const trackId = req.params.trackId;
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(trackId)) {
      return res.status(400).json({ error: 'Invalid track ID.' });
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const reqHeaders: Record<string, string> = {
      'User-Agent': 'SonoraAudioStudio/1.0',
      Accept: 'audio/*,*/*;q=0.8',
    };
    const range = req.headers.range;
    if (typeof range === 'string' && /^bytes=\d*-\d*$/.test(range)) {
      reqHeaders.Range = range;
    }

    for (const host of AUDIUS_HOSTS) {
      try {
        const upstream = await fetchPublicAudioWithSafeRedirects(
          `${host}/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=Sonora`,
          reqHeaders,
          controller.signal
        );
        if (!upstream.ok || !upstream.body) continue;

        const ctype = upstream.headers.get('content-type') || 'audio/mpeg';
        if (!ctype.startsWith('audio/') && !ctype.includes('octet-stream') && !ctype.includes('mp4')) {
          continue;
        }

        res.status(upstream.status);
        res.setHeader('Content-Type', ctype);
        res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
        const contentLength = upstream.headers.get('content-length');
        if (contentLength) res.setHeader('Content-Length', contentLength);
        const contentRange = upstream.headers.get('content-range');
        if (contentRange) res.setHeader('Content-Range', contentRange);
        res.setHeader('Cache-Control', 'public, max-age=300');

        const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
        nodeStream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
        return;
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        // Try next discovery host
      }
    }

    if (!res.headersSent) {
      res.status(502).json({ error: 'Track audio stream is temporarily unavailable.' });
    }
  });

  // Companion Chrome/Edge Manifest V3 extension ZIP download (STORE method, zero extra deps)
  const EXTENSION_FILES = [
    'manifest.json',
    'background.js',
    'offscreen.html',
    'offscreen.js',
    'popup.html',
    'popup.js',
    'README.md',
  ] as const;

  const CRC32_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC32_TABLE[i] = c >>> 0;
  }
  function crc32(buf: Buffer): number {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function buildStoreZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
    const localParts: Buffer[] = [];
    const centralParts: Buffer[] = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBuf = Buffer.from(entry.name, 'utf8');
      const sum = crc32(entry.data);
      const size = entry.data.length;

      const local = Buffer.alloc(30 + nameBuf.length);
      local.writeUInt32LE(0x04034b50, 0); // local file header signature
      local.writeUInt16LE(20, 4); // version needed
      local.writeUInt16LE(0, 6); // flags
      local.writeUInt16LE(0, 8); // compression = STORE
      local.writeUInt16LE(0, 10); // mod time
      local.writeUInt16LE(0x5421, 12); // mod date
      local.writeUInt32LE(sum, 14);
      local.writeUInt32LE(size, 18);
      local.writeUInt32LE(size, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      local.writeUInt16LE(0, 28);
      nameBuf.copy(local, 30);

      localParts.push(local, entry.data);

      const central = Buffer.alloc(46 + nameBuf.length);
      central.writeUInt32LE(0x02014b50, 0); // central dir header
      central.writeUInt16LE(20, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(0, 8);
      central.writeUInt16LE(0, 10);
      central.writeUInt16LE(0, 12);
      central.writeUInt16LE(0x5421, 14);
      central.writeUInt32LE(sum, 16);
      central.writeUInt32LE(size, 20);
      central.writeUInt32LE(size, 24);
      central.writeUInt16LE(nameBuf.length, 28);
      central.writeUInt16LE(0, 30);
      central.writeUInt16LE(0, 32);
      central.writeUInt16LE(0, 34);
      central.writeUInt16LE(0, 36);
      central.writeUInt32LE(0, 38);
      central.writeUInt32LE(offset, 42);
      nameBuf.copy(central, 46);
      centralParts.push(central);

      offset += local.length + size;
    }

    const centralBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralBuf, eocd]);
  }

  app.get('/api/extension/download', async (_req, res) => {
    try {
      const extRoot = path.resolve(__dirname, 'chrome-extension');
      const boundary = extRoot.endsWith(path.sep) ? extRoot : `${extRoot}${path.sep}`;
      const entries: Array<{ name: string; data: Buffer }> = [];

      for (const filename of EXTENSION_FILES) {
        const resolved = path.resolve(extRoot, filename);
        if (!resolved.startsWith(boundary)) {
          res.status(403).json({ error: 'Invalid extension path.' });
          return;
        }
        const data = await fs.readFile(resolved);
        entries.push({ name: `sonora-ytm-bridge/${filename}`, data });
      }

      const zipBuf = buildStoreZip(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="sonora-ytm-bridge-mv3.zip"');
      res.setHeader('Content-Length', String(zipBuf.length));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(zipBuf);
    } catch {
      res.status(500).json({ error: 'Extension package is currently unavailable.' });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sonora server listening on http://localhost:${PORT}`);
  });
}

startServer();
