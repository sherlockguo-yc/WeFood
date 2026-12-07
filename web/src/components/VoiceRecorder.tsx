import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { api, message } from '../api.js';
import { Button } from './Ui.js';

const MAX_MS = 90_000;
const AUDIO_BITS = 32_000;
/** 安卓 Chrome 录 webm/opus，iOS Safari 录 mp4；两种上游都支持。 */
const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mpeg'];

/** 录音需要安全上下文（HTTPS 或 localhost）和 MediaRecorder；缺一个就只能打字。 */
export const canRecordAudio = () =>
  typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

const filenameOf = (mime: string) => (mime.includes('mp4') ? 'voice.mp4' : mime.includes('mpeg') ? 'voice.mp3' : 'voice.webm');

export function VoiceRecorder({ onText, disabled }: { onText: (text: string) => void; disabled?: boolean }) {
  const [state, setState] = useState<'idle' | 'recording' | 'uploading'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const tick = useRef(0), limit = useRef(0);
  const cancelled = useRef(false);

  const release = () => {
    window.clearInterval(tick.current); window.clearTimeout(limit.current);
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null; recorder.current = null;
  };
  useEffect(() => release, []);

  function stop() {
    window.clearInterval(tick.current); window.clearTimeout(limit.current);
    recorder.current?.stop();
  }

  async function start() {
    setError('');
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MIME_CANDIDATES.find(type => MediaRecorder.isTypeSupported(type));
      const rec = new MediaRecorder(media, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: AUDIO_BITS });
      chunks.current = []; cancelled.current = false;
      rec.ondataavailable = event => { if (event.data.size) chunks.current.push(event.data); };
      rec.onstop = () => { void finish(rec.mimeType || mime || 'audio/webm'); };
      stream.current = media; recorder.current = rec;
      rec.start(1000);
      setSeconds(0); setState('recording');
      tick.current = window.setInterval(() => setSeconds(value => value + 1), 1000);
      limit.current = window.setTimeout(stop, MAX_MS);
    } catch {
      setError('没有获得麦克风权限，可以直接在下面打字');
      setState('idle');
    }
  }

  function cancel() {
    cancelled.current = true;
    stop();
  }

  async function finish(mime: string) {
    const blob = new Blob(chunks.current, { type: mime });
    chunks.current = [];
    release();
    if (cancelled.current) { setState('idle'); setSeconds(0); return; }
    if (!blob.size) { setError('没有录到声音，请再试一次'); setState('idle'); return; }
    setState('uploading');
    try {
      const form = new FormData();
      form.append('audio', blob, filenameOf(mime));
      const result = await api<{ text: string }>('/voice/transcribe', { method: 'POST', body: form });
      onText(result.text);
      setSeconds(0);
    } catch (x) { setError(message(x)); }
    finally { setState('idle'); }
  }

  return (
    <div className="voice-recorder">
      {state === 'recording'
        ? <div className="row">
          <Button variant="danger" onClick={stop}><Square size={16} aria-hidden />完成（{seconds} 秒）</Button>
          <Button variant="ghost" onClick={cancel}>取消录音</Button>
        </div>
        : <Button variant="soft" onClick={() => void start()} disabled={disabled || state === 'uploading'}>
          <Mic size={16} aria-hidden />{state === 'uploading' ? '正在识别…' : '开始录音'}
        </Button>}
      {state === 'recording' && <p className="muted small">正在录音，最长 90 秒；说完点「完成」。</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  );
}
