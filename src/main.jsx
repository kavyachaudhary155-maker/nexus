import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp,
  AudioLines, Battery, Bluetooth, Bot, Check, ChevronDown, CircleHelp,
  Command, Cpu, Gauge, Headphones, LayoutDashboard, Mic, MicOff,
  MessageSquare, Minus, Navigation, Pause, Play, Power, Radio, Radar,
  RefreshCw, Scan, Send, Settings2, Shield, ShieldAlert, Signal,
  Smartphone, Sparkles, Square, Sun, Volume2, VolumeX, Wifi, X,
  Zap, Bot as BotIcon
} from 'lucide-react';
import './styles.css';

const SERVICE_UUID = '0000ffe0-0000-1000-8000-00805f9b34fb';
const CHARACTERISTIC_UUID = '0000ffe1-0000-1000-8000-00805f9b34fb';

const initialTelemetry = {
  front: 74,
  left: 112,
  right: 86,
  battery: 7.6,
  mode: 'STANDBY',
  moving: false,
  line: 'CENTER',
  obstacle: 'CLEAR',
  updatedAt: Date.now(),
};

const initialMessages = [
  {
    role: 'assistant',
    text: 'JARVIS systems are standing by. I can explain live sensor readings, scan the surroundings, or help operate NEXUS-X.',
    time: 'NOW',
  },
];

function timeLabel() {
  return new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(new Date());
}

function App() {
  const [activePage, setActivePage] = useState('overview');
  const [demoMode, setDemoMode] = useState(true);
  const [connected, setConnected] = useState(false);
  const [deviceName, setDeviceName] = useState('No vehicle connected');
  const [busy, setBusy] = useState(false);
  const [telemetry, setTelemetry] = useState(initialTelemetry);
  const [messages, setMessages] = useState(initialMessages);
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(true);
  const [assistantState, setAssistantState] = useState('READY');
  const [toast, setToast] = useState('');
  const [scanAngle, setScanAngle] = useState(0);
  const [scanHistory, setScanHistory] = useState([74, 90, 105, 112, 100, 86, 82, 95, 112, 98]);
  const [speed, setSpeed] = useState(55);
  const [apiReady, setApiReady] = useState(false);

  const deviceRef = useRef(null);
  const serverRef = useRef(null);
  const characteristicRef = useRef(null);
  const recognitionRef = useRef(null);
  const telemetryRef = useRef(telemetry);
  const messageEndRef = useRef(null);
  const toastTimerRef = useRef(null);
  const demoTimerRef = useRef(null);
  const commandLockRef = useRef(false);

  useEffect(() => { telemetryRef.current = telemetry; }, [telemetry]);
  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);
  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    if (demoTimerRef.current) clearInterval(demoTimerRef.current);
    try { recognitionRef.current?.stop(); } catch { /* no-op */ }
    try { deviceRef.current?.gatt?.disconnect(); } catch { /* no-op */ }
  }, []);

  const notify = useCallback((message) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 3000);
  }, []);

  const addMessage = useCallback((role, text) => {
    setMessages((current) => [...current, { role, text, time: timeLabel() }].slice(-30));
  }, []);

  const speak = useCallback((text) => {
    if (!speaking || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.02;
    utterance.pitch = 0.92;
    utterance.volume = 1;
    utterance.onstart = () => setAssistantState('SPEAKING');
    utterance.onend = () => setAssistantState('READY');
    window.speechSynthesis.speak(utterance);
  }, [speaking]);

  const showAssistantReply = useCallback((text) => {
    addMessage('assistant', text);
    speak(text);
  }, [addMessage, speak]);

  const parseTelemetryLine = useCallback((line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed);
      const next = {
        front: Number.isFinite(Number(parsed.front)) ? Number(parsed.front) : undefined,
        left: Number.isFinite(Number(parsed.left)) ? Number(parsed.left) : undefined,
        right: Number.isFinite(Number(parsed.right)) ? Number(parsed.right) : undefined,
        battery: Number.isFinite(Number(parsed.battery)) ? Number(parsed.battery) : undefined,
        mode: parsed.mode ? String(parsed.mode).toUpperCase() : undefined,
        moving: typeof parsed.moving === 'boolean' ? parsed.moving : undefined,
        line: parsed.line ? String(parsed.line).toUpperCase() : undefined,
        obstacle: parsed.obstacle ? String(parsed.obstacle).toUpperCase() : undefined,
        updatedAt: Date.now(),
      };
      setTelemetry((old) => ({ ...old, ...Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)) }));
      if (next.left !== undefined || next.front !== undefined || next.right !== undefined) {
        setScanHistory((old) => [...old.slice(-18), next.front ?? old[old.length - 1]]);
      }
      return;
    } catch { /* accept key-value telemetry below */ }

    // Also accepts compact CSV: STATUS,MODE=AUTO,FRONT=42,LEFT=65,RIGHT=18,BATTERY=7.4
    const fields = trimmed.split(',');
    const values = {};
    for (const field of fields) {
      const splitAt = field.indexOf('=');
      if (splitAt < 0) continue;
      const key = field.slice(0, splitAt).trim().toLowerCase();
      const raw = field.slice(splitAt + 1).trim();
      if (['front', 'left', 'right', 'battery'].includes(key)) values[key] = Number(raw);
      if (key === 'mode' || key === 'line' || key === 'obstacle') values[key] = raw.toUpperCase();
      if (key === 'moving') values.moving = raw === '1' || raw.toLowerCase() === 'true';
    }
    if (Object.keys(values).length) {
      values.updatedAt = Date.now();
      setTelemetry((old) => ({ ...old, ...values }));
    }
  }, []);

  const handleBluetoothNotification = useCallback((event) => {
    const value = event.target.value;
    const decoded = new TextDecoder().decode(value);
    const chunks = decoded.split(/[\r\n]+/).filter(Boolean);
    chunks.forEach(parseTelemetryLine);
  }, [parseTelemetryLine]);

  const disconnectVehicle = useCallback(() => {
    try { deviceRef.current?.gatt?.disconnect(); } catch { /* no-op */ }
    deviceRef.current = null;
    serverRef.current = null;
    characteristicRef.current = null;
    setConnected(false);
    setDeviceName('No vehicle connected');
    setTelemetry((old) => ({ ...old, mode: 'STANDBY', moving: false }));
    notify('Vehicle disconnected');
  }, [notify]);

  const connectVehicle = useCallback(async () => {
    if (!navigator.bluetooth) {
      notify('Web Bluetooth is unavailable here. Use Chrome on Android or desktop over HTTPS.');
      return;
    }
    try {
      setBusy(true);
      const device = await navigator.bluetooth.requestDevice({
        filters: [
          { services: [SERVICE_UUID] },
          { namePrefix: 'HMSoft' },
          { namePrefix: 'HM-10' },
          { namePrefix: 'HM10' },
          { namePrefix: 'BT05' },
        ],
        optionalServices: [SERVICE_UUID],
      });
      deviceRef.current = device;
      device.addEventListener('gattserverdisconnected', () => {
        setConnected(false);
        setDeviceName('No vehicle connected');
        serverRef.current = null;
        characteristicRef.current = null;
        setTelemetry((old) => ({ ...old, mode: 'STANDBY', moving: false }));
        notify('Bluetooth connection lost');
      });
      const server = await device.gatt.connect();
      serverRef.current = server;
      const service = await server.getPrimaryService(SERVICE_UUID);
      const characteristic = await service.getCharacteristic(CHARACTERISTIC_UUID);
      characteristicRef.current = characteristic;
      if (characteristic.properties.notify || characteristic.properties.indicate) {
        await characteristic.startNotifications();
        characteristic.addEventListener('characteristicvaluechanged', handleBluetoothNotification);
      }
      setConnected(true);
      setDemoMode(false);
      setTelemetry((old) => ({ ...old, front: null, left: null, right: null, battery: null, mode: 'STANDBY', moving: false, updatedAt: Date.now() }));
      setDeviceName(device.name || 'HM-10 BLE device');
      notify(`Connected to ${device.name || 'HM-10'}`);
      // Request an initial status frame directly: React state updates are asynchronous.
      try {
        const payload = new TextEncoder().encode('STATUS?\n');
        if (characteristic.writeValueWithoutResponse && characteristic.properties.writeWithoutResponse) await characteristic.writeValueWithoutResponse(payload);
        else if (characteristic.writeValueWithResponse && characteristic.properties.write) await characteristic.writeValueWithResponse(payload);
        else if (characteristic.writeValue) await characteristic.writeValue(payload);
      } catch { /* device may not emit status until the first scan */ }
    } catch (error) {
      if (error?.name !== 'NotFoundError') notify(error?.message || 'Could not connect to BLE device');
    } finally {
      setBusy(false);
    }
  }, [handleBluetoothNotification, notify]);

  const writeCommand = useCallback(async (command) => {
    if (!connected || !characteristicRef.current) {
      if (!demoMode) notify('Connect the HM-10 first, or enable demo mode.');
      return false;
    }
    const payload = new TextEncoder().encode(`${command}\n`);
    const characteristic = characteristicRef.current;
    if (characteristic.writeValueWithoutResponse && characteristic.properties.writeWithoutResponse) {
      await characteristic.writeValueWithoutResponse(payload);
    } else if (characteristic.writeValueWithResponse && characteristic.properties.write) {
      await characteristic.writeValueWithResponse(payload);
    } else if (characteristic.writeValue) {
      await characteristic.writeValue(payload);
    } else {
      throw new Error('HM-10 characteristic does not support writing');
    }
    return true;
  }, [connected, demoMode, notify]);

  const sendCommand = useCallback(async (command, label) => {
    if (demoMode && !connected) {
      if (command === 'STOP') setTelemetry((old) => ({ ...old, moving: false, mode: 'STANDBY' }));
      else if (command.startsWith('MODE:')) setTelemetry((old) => ({ ...old, mode: command.split(':')[1] }));
      else if (command.startsWith('MOVE:')) setTelemetry((old) => ({ ...old, moving: true, mode: 'REMOTE' }));
      notify(`${label || command} · demo only`);
      return;
    }
    try {
      await writeCommand(command);
      if (command === 'STOP') setTelemetry((old) => ({ ...old, moving: false, mode: 'STANDBY' }));
      if (command.startsWith('MODE:')) setTelemetry((old) => ({ ...old, mode: command.split(':')[1] }));
      if (command.startsWith('MOVE:')) setTelemetry((old) => ({ ...old, moving: true }));
      notify(label || `Sent ${command}`);
    } catch (error) {
      notify(error?.message || 'Command could not be sent');
    }
  }, [demoMode, notify, writeCommand]);

  const runScan = useCallback(async () => {
    setAssistantState('SCANNING');
    setScanAngle(0);
    await sendCommand('SCAN', 'Radar scan requested');
    if (demoMode && !connected) {
      const samples = [
        { front: 76, left: 118, right: 43, updatedAt: Date.now() },
        { front: 76, left: 118, right: 43, updatedAt: Date.now() },
      ];
      setTelemetry((old) => ({ ...old, ...samples[0], obstacle: 'RIGHT SIDE NEAR' }));
      setScanHistory((old) => [...old.slice(-12), 76, 118, 43]);
    }
    setTimeout(() => setAssistantState('READY'), 1200);
  }, [connected, demoMode, sendCommand]);

  const localResponse = useCallback((question) => {
    const q = question.toLowerCase();
    const t = telemetryRef.current;
    if (q.includes('scan') || q.includes('surround') || q.includes('obstacle')) {
      return `Latest sensor report: front ${t.front ?? 'unavailable'} centimetres, left ${t.left ?? 'unavailable'} centimetres, and right ${t.right ?? 'unavailable'} centimetres. ${t.obstacle === 'CLEAR' ? 'No obstacle is flagged by the current readings.' : `Status: ${t.obstacle || 'measurements available'}.`} These are limited sensor measurements, not a guarantee that the full route is clear.`;
    }
    if (q.includes('battery') || q.includes('power')) return `The latest battery reading is ${t.battery ?? 'unavailable'} volts. ${t.battery && t.battery < 6.8 ? 'That is low for this example configuration; stop and inspect the power system.' : 'I am not seeing a low-voltage flag in the current data.'}`;
    if (q.includes('mode') || q.includes('status')) return `NEXUS-X is in ${t.mode} mode. The motion state is ${t.moving ? 'moving' : 'stopped'}. Front sensor: ${t.front ?? 'unavailable'} centimetres. Bluetooth: ${connected ? 'connected' : 'not connected'}.`;
    if (q.includes('help') || q.includes('what can')) return 'You can ask me to scan the surroundings, report obstacle distances, check battery voltage, explain the current driving mode, or request a status report. Driving commands are handled by the local vehicle controller.';
    if (q.includes('stop')) return 'For safety, use the red emergency stop control. It sends STOP directly to the vehicle controller without waiting for cloud AI.';
    return `I heard you: “${question}”. The local demo assistant can report vehicle data and explain the available controls. Configure the Vercel AI endpoint and add an OpenAI API key to enable full conversational responses.`;
  }, [connected]);

  const askJarvis = useCallback(async (rawQuestion) => {
    const question = rawQuestion.trim();
    if (!question) return;
    addMessage('user', question);
    setInput('');

    // Safety-critical stop requests bypass cloud AI and go straight to the local vehicle controller.
    if (/^(jarvis[, ]*)?(emergency stop|stop|stop the car|halt)( please)?[.! ]*$/i.test(question)) {
      setAssistantState('READY');
      await sendCommand('STOP', 'Emergency stop sent locally');
      const stopReply = connected ? 'Emergency stop command sent directly to the vehicle controller. Confirm that the motors have stopped.' : 'Emergency stop is available when the vehicle is connected. In demo mode, no motors are controlled.';
      showAssistantReply(stopReply);
      return;
    }

    if (/^(jarvis[, ]*)?(scan|scan surroundings|scan the area|scan the surroundings)( please)?[.! ]*$/i.test(question)) {
      await sendCommand('SCAN', 'Radar scan requested');
    }

    setAssistantState('THINKING');
    const context = {
      front: telemetryRef.current.front,
      left: telemetryRef.current.left,
      right: telemetryRef.current.right,
      battery: telemetryRef.current.battery,
      mode: telemetryRef.current.mode,
      moving: telemetryRef.current.moving,
      line: telemetryRef.current.line,
      obstacle: telemetryRef.current.obstacle,
      bluetoothConnected: connected,
      dataSource: connected ? 'live-device' : 'demo-simulation',
      updatedAt: telemetryRef.current.updatedAt,
    };
    try {
      const response = await fetch('/api/jarvis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: question, telemetry: context, history: messages.slice(-8).map(({ role, text }) => ({ role, content: text })) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'AI endpoint unavailable');
      setApiReady(true);
      showAssistantReply(data.reply || 'I did not receive a text response.');
    } catch {
      setApiReady(false);
      showAssistantReply(localResponse(question));
    } finally {
      setAssistantState('READY');
    }
  }, [addMessage, connected, localResponse, messages, sendCommand, showAssistantReply]);

  const startListening = useCallback(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      notify('Voice recognition is not available in this browser. Try Chrome.');
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => { setListening(true); setAssistantState('LISTENING'); };
    recognition.onerror = (event) => {
      setListening(false);
      setAssistantState('READY');
      notify(event.error === 'not-allowed' ? 'Microphone permission was blocked.' : `Voice input: ${event.error}`);
    };
    recognition.onend = () => { setListening(false); setAssistantState('READY'); };
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) askJarvis(transcript);
    };
    recognitionRef.current = recognition;
    recognition.start();
  }, [askJarvis, listening, notify]);

  const handleEmergencyStop = useCallback(async () => {
    // STOP is sent locally over BLE; never routed through the cloud AI.
    await sendCommand('STOP', 'Emergency stop sent');
    setTelemetry((old) => ({ ...old, moving: false, mode: 'STANDBY' }));
    addMessage('assistant', 'Emergency stop requested. The local vehicle controller should confirm the motor stop.');
    speak('Emergency stop requested.');
  }, [addMessage, sendCommand, speak]);

  useEffect(() => {
    if (!demoMode || connected) {
      if (demoTimerRef.current) clearInterval(demoTimerRef.current);
      return;
    }
    demoTimerRef.current = setInterval(() => {
      setTelemetry((old) => {
        const jitter = () => Math.round((Math.random() - 0.5) * 10);
        const front = Math.max(24, Math.min(150, old.front + jitter()));
        const left = Math.max(24, Math.min(150, old.left + jitter()));
        const right = Math.max(24, Math.min(150, old.right + jitter()));
        return { ...old, front, left, right, updatedAt: Date.now() };
      });
      setScanAngle((old) => (old + 9) % 180);
    }, 1500);
    return () => clearInterval(demoTimerRef.current);
  }, [demoMode, connected]);

  const sensorStatus = useMemo(() => {
    if (telemetry.front == null || telemetry.left == null || telemetry.right == null) return { label: 'NO DATA', tone: 'muted' };
    if (telemetry.front < 25 || telemetry.left < 25 || telemetry.right < 25) return { label: 'OBSTACLE NEAR', tone: 'danger' };
    if (telemetry.front < 45) return { label: 'CAUTION', tone: 'warning' };
    return { label: 'SENSORS NORMAL', tone: 'good' };
  }, [telemetry]);

  const sendChatForm = (event) => {
    event.preventDefault();
    askJarvis(input);
  };

  const movement = (direction) => sendCommand(`MOVE:${direction}`, `${direction} command`);
  const stopMovement = () => sendCommand('STOP', 'Stop command');

  const renderRadar = () => (
    <div className="radar-wrap">
      <div className="radar-topline"><span><span className="live-dot" /> LIVE SCAN FIELD</span><span className="radar-units">RANGE · 150 CM</span></div>
      <div className="radar-screen">
        <svg className="radar-svg" viewBox="0 0 520 300" role="img" aria-label="Radar display showing nearby objects">
          <defs>
            <radialGradient id="radarGlow"><stop offset="0%" stopColor="#1dd6cb" stopOpacity=".11"/><stop offset="100%" stopColor="#1dd6cb" stopOpacity="0"/></radialGradient>
            <linearGradient id="sweepGradient" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stopColor="#36e2d3" stopOpacity=".02"/><stop offset="100%" stopColor="#36e2d3" stopOpacity=".28"/></linearGradient>
          </defs>
          <path d="M45 260 A215 215 0 0 1 475 260" fill="url(#radarGlow)" />
          {[70, 135, 200].map((r) => <path key={r} d={`M ${260-r} 260 A ${r} ${r} 0 0 1 ${260+r} 260`} fill="none" stroke="rgba(62,220,207,.22)" strokeWidth="1" />)}
          <path d="M45 260 H475 M260 260 V45 M108 108 L412 260 M412 108 L108 260" stroke="rgba(62,220,207,.18)" strokeWidth="1" />
          <path d={`M260 260 L${260 + 210 * Math.cos((180-scanAngle)*Math.PI/180)} ${260 - 210 * Math.sin((180-scanAngle)*Math.PI/180)} L260 260`} fill="url(#sweepGradient)" />
          <path d="M260 260 L260 45" stroke="#43e4d4" strokeOpacity=".3" strokeDasharray="3 6" />
          <circle cx="260" cy="260" r="5" fill="#79fff1" />
          <circle cx="260" cy="260" r="13" fill="none" stroke="#79fff1" strokeOpacity=".35" />
          {[
            { x: 260 - Math.max(0, Math.min(180, telemetry.left || 80)) * 1.02, y: 260 - Math.max(0, Math.min(180, telemetry.left || 80)) * .48, color: telemetry.left < 25 ? '#ff647a' : '#f8bd60' },
            { x: 260, y: 260 - Math.max(0, Math.min(180, telemetry.front || 80)) * 1.04, color: telemetry.front < 25 ? '#ff647a' : '#53e3d4' },
            { x: 260 + Math.max(0, Math.min(180, telemetry.right || 80)) * 1.02, y: 260 - Math.max(0, Math.min(180, telemetry.right || 80)) * .48, color: telemetry.right < 25 ? '#ff647a' : '#f8bd60' },
          ].map((point, index) => <g key={index}><circle cx={point.x} cy={point.y} r="9" fill={point.color} opacity=".12"/><circle cx={point.x} cy={point.y} r="4" fill={point.color}/><circle cx={point.x} cy={point.y} r="9" fill="none" stroke={point.color} strokeOpacity=".55" /></g>)}
          <text x="260" y="26" fill="rgba(175,212,221,.7)" fontSize="10" textAnchor="middle">FRONT</text>
          <text x="35" y="272" fill="rgba(175,212,221,.7)" fontSize="10">LEFT</text>
          <text x="485" y="272" fill="rgba(175,212,221,.7)" fontSize="10" textAnchor="end">RIGHT</text>
        </svg>
        <div className="radar-center-label"><span>VEHICLE</span><b>⌃</b></div>
      </div>
      <div className="radar-readings">
        <div><span className="reading-dot teal"/><small>FRONT</small><strong>{telemetry.front ?? '—'}<i>cm</i></strong></div>
        <div><span className="reading-dot amber"/><small>LEFT</small><strong>{telemetry.left ?? '—'}<i>cm</i></strong></div>
        <div><span className="reading-dot amber"/><small>RIGHT</small><strong>{telemetry.right ?? '—'}<i>cm</i></strong></div>
      </div>
    </div>
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-lockup">
          <div className="brand-mark"><div className="brand-core"/><span/></div>
          <div><div className="brand-name">NEXUS<span>-X</span></div><div className="brand-sub">AUTONOMOUS SYSTEMS</div></div>
        </div>
        <div className="sidebar-caption">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={activePage === 'overview' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('overview')}><LayoutDashboard size={17}/><span>Overview</span><span className="nav-active-dot"/></button>
          <button className={activePage === 'assistant' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('assistant')}><Bot size={17}/><span>JARVIS assistant</span></button>
          <button className={activePage === 'vehicle' ? 'nav-item active' : 'nav-item'} onClick={() => setActivePage('vehicle')}><Navigation size={17}/><span>Vehicle control</span></button>
        </nav>
        <div className="sidebar-caption system-caption">SYSTEM</div>
        <div className="sidebar-status-card">
          <div className="sidebar-status-head"><span className="status-pulse"/> SYSTEM STATUS</div>
          <div className="sidebar-status-row"><span>AI core</span><strong className={apiReady ? 'green-text' : 'amber-text'}>{apiReady ? 'ONLINE' : 'LOCAL'}</strong></div>
          <div className="sidebar-status-row"><span>BLE link</span><strong className={connected ? 'green-text' : 'muted-text'}>{connected ? 'CONNECTED' : 'OFFLINE'}</strong></div>
          <div className="sidebar-status-row"><span>Safety layer</span><strong className="green-text">ACTIVE</strong></div>
        </div>
        <div className="sidebar-bottom">
          <div className="operator-avatar">K</div>
          <div className="operator-info"><strong>OPERATOR</strong><span>NEXUS-X pilot</span></div>
          <button className="icon-button small" title="Settings" onClick={() => notify('Settings panel will be added in the next build.')}><Settings2 size={16}/></button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb"><span>COMMAND CENTER</span><span className="crumb-slash">/</span><strong>{activePage === 'overview' ? 'OVERVIEW' : activePage === 'assistant' ? 'JARVIS INTERFACE' : 'VEHICLE CONTROL'}</strong></div>
          <div className="topbar-actions">
            <div className="system-clock"><span className="live-dot"/>{timeLabel()} <span>IST</span></div>
            <div className="connection-pill" title={deviceName}><span className={connected ? 'connection-dot online' : 'connection-dot'}/>{connected ? 'HM-10 LINKED' : 'NO VEHICLE LINK'}</div>
            <button className="top-connect" disabled={busy} onClick={connected ? disconnectVehicle : connectVehicle}>
              {connected ? <><Bluetooth size={15}/> Disconnect</> : <><Bluetooth size={15}/> {busy ? 'Connecting…' : 'Connect BLE'}</>}
            </button>
          </div>
        </header>

        <div className="page-wrap">
          <section className="welcome-row">
            <div>
              <div className="eyebrow"><span className="eyebrow-line"/> INTELLIGENT VEHICLE INTERFACE <span className="eyebrow-line"/></div>
              <h1>{activePage === 'assistant' ? <>Meet your <em>JARVIS.</em></> : activePage === 'vehicle' ? <>Vehicle <em>control.</em></> : <>Command <em>with intelligence.</em></>}</h1>
              <p>{activePage === 'assistant' ? 'A conversational layer for your vehicle, powered by live telemetry.' : activePage === 'vehicle' ? 'Manual controls, autonomous modes and a real-time view of your rover.' : 'Your robotics command center. Monitor, communicate and take control.'}</p>
            </div>
            <div className="welcome-right">
              <div className="date-chip"><span className="date-chip-icon"><Activity size={15}/></span><div><small>MISSION STATUS</small><strong>{connected ? 'VEHICLE LINKED' : 'STANDBY MODE'}</strong></div></div>
              <div className="demo-switch-wrap"><span>DEMO SIMULATION</span><button className={`toggle ${demoMode ? 'on' : ''}`} onClick={() => { setDemoMode(!demoMode); notify(!demoMode ? 'Demo telemetry enabled' : 'Demo telemetry disabled'); }} aria-label="Toggle demo mode"><span/></button></div>
            </div>
          </section>

          <section className="metrics-grid">
            <div className="metric-card"><div className="metric-head"><span>FRONT CLEARANCE</span><Radar size={16}/></div><div className="metric-value">{telemetry.front ?? '—'}<small>cm</small></div><div className="metric-foot"><span className={telemetry.front == null ? 'muted-text' : telemetry.front < 25 ? 'text-red' : 'text-teal'}>{telemetry.front == null ? 'NO SENSOR DATA' : telemetry.front < 25 ? 'OBSTACLE NEAR' : 'RANGE DETECTED'}</span><span className="metric-mini-bars"><i/><i/><i/><i/><i/></span></div></div>
            <div className="metric-card"><div className="metric-head"><span>BATTERY VOLTAGE</span><Battery size={16}/></div><div className="metric-value">{telemetry.battery?.toFixed?.(1) ?? '—'}<small>V</small></div><div className="metric-foot"><span className="text-teal">LIVE READING</span><span className="metric-foot-note">Pack monitor</span></div></div>
            <div className="metric-card"><div className="metric-head"><span>DRIVING MODE</span><Gauge size={16}/></div><div className="metric-mode">{telemetry.mode || 'STANDBY'}</div><div className="metric-foot"><span className={telemetry.moving ? 'text-amber' : 'text-teal'}>{telemetry.moving ? 'MOTION ACTIVE' : 'VEHICLE STOPPED'}</span><span className="mode-bars"><i/><i/><i/></span></div></div>
            <div className="metric-card"><div className="metric-head"><span>SENSOR HEALTH</span><Shield size={16}/></div><div className={`metric-mode ${sensorStatus.tone === 'danger' ? 'text-red' : sensorStatus.tone === 'warning' ? 'text-amber' : ''}`}>{sensorStatus.label}</div><div className="metric-foot"><span className="text-teal">{connected ? 'DEVICE TELEMETRY' : 'SIMULATED DATA'}</span><span className="health-check"><Check size={13}/></span></div></div>
          </section>

          {activePage === 'assistant' ? (
            <section className="assistant-page-grid">
              <AssistantPanel messages={messages} input={input} setInput={setInput} onSubmit={sendChatForm} onMic={startListening} listening={listening} assistantState={assistantState} speaking={speaking} setSpeaking={setSpeaking} onScan={runScan} endRef={messageEndRef}/>
              <div className="side-stack"><div className="panel-card compact-radar">{renderRadar()}</div><VehicleQuickStatus telemetry={telemetry} connected={connected} demoMode={demoMode}/></div>
            </section>
          ) : activePage === 'vehicle' ? (
            <section className="vehicle-page-grid">
              <div className="panel-card control-card"><PanelHeading icon={<Command size={16}/>} title="DRIVE COMMAND" subtitle="MANUAL CONTROL INTERFACE"/><div className="drive-state"><span className={telemetry.moving ? 'state-dot moving' : 'state-dot'}/><span>{telemetry.moving ? 'MOVEMENT COMMAND ACTIVE' : 'MOTORS IN STANDBY'}</span></div><DrivePad onMove={movement} onStop={stopMovement}/><div className="speed-control"><div><span>VIRTUAL SPEED LIMIT</span><strong>{speed}%</strong></div><input type="range" min="20" max="100" value={speed} onChange={(event) => setSpeed(Number(event.target.value))}/><small>Speed setting is a UI value; firmware must implement and enforce it.</small></div><button className="emergency-button full" onClick={handleEmergencyStop}><ShieldAlert size={17}/> EMERGENCY STOP</button></div>
              <div className="panel-card mode-card"><PanelHeading icon={<Cpu size={16}/>} title="DRIVING PROFILES" subtitle="SELECT VEHICLE BEHAVIOUR"/><div className="mode-list"><ModeButton icon={<Radio size={18}/>} name="Remote control" desc="Phone-controlled movement" active={telemetry.mode === 'REMOTE'} onClick={() => sendCommand('MODE:REMOTE', 'Remote mode selected')}/><ModeButton icon={<Radar size={18}/>} name="Autonomous navigation" desc="Local obstacle response" active={telemetry.mode === 'AUTO'} onClick={() => sendCommand('MODE:AUTO', 'Autonomous mode selected')}/><ModeButton icon={<Scan size={18}/>} name="Line following" desc="Track sensor mode" active={telemetry.mode === 'LINE'} onClick={() => sendCommand('MODE:LINE', 'Line-following mode selected')}/></div><button className="secondary-wide" onClick={runScan}><Radar size={16}/> RUN SURROUNDING SCAN</button><div className="safety-note"><Shield size={16}/><span>Local obstacle checks and physical emergency stop must remain active in the Arduino firmware. Cloud AI is not part of the motor safety loop.</span></div></div>
            </section>
          ) : (
            <section className="dashboard-grid">
              <div className="left-column">
                <div className="panel-card radar-card"><div className="panel-heading"><div className="panel-title-icon"><Radar size={16}/></div><div><h2>Environmental radar</h2><p>ULTRASONIC SENSOR ARRAY · LIVE FIELD</p></div><button className="scan-button" onClick={runScan}><RefreshCw size={14}/> SCAN AREA</button></div>{renderRadar()}</div>
                <div className="panel-card assistant-card"><PanelHeading icon={<Bot size={16}/>} title="JARVIS assistant" subtitle="CONVERSATIONAL VEHICLE INTELLIGENCE"/><div className="assistant-inline"><div className={`assistant-orb ${assistantState.toLowerCase()}`}><div className="orb-ring ring-one"/><div className="orb-ring ring-two"/><div className="orb-core"><AudioLines size={27}/></div></div><div className="assistant-inline-copy"><div className="assistant-state-label"><span className="live-dot"/>{assistantState === 'THINKING' ? 'PROCESSING REQUEST' : assistantState === 'SCANNING' ? 'SCANNING ENVIRONMENT' : assistantState === 'LISTENING' ? 'LISTENING' : 'JARVIS READY'}</div><p>“{connected ? 'Vehicle telemetry is connected. Ask me about current sensor readings.' : 'I am ready. Connect your car or explore in demo mode.'}”</p><button className="text-link" onClick={() => setActivePage('assistant')}>OPEN CONVERSATION <ArrowRight size={14}/></button></div></div></div>
              </div>
              <div className="right-column">
                <div className="panel-card control-card"><PanelHeading icon={<Command size={16}/>} title="Drive command" subtitle="MANUAL CONTROL"/><div className="drive-state"><span className={telemetry.moving ? 'state-dot moving' : 'state-dot'}/><span>{telemetry.moving ? 'MOVEMENT COMMAND ACTIVE' : 'MOTORS IN STANDBY'}</span></div><DrivePad onMove={movement} onStop={stopMovement}/><button className="emergency-button full" onClick={handleEmergencyStop}><ShieldAlert size={16}/> EMERGENCY STOP</button></div>
                <div className="panel-card modes-panel"><PanelHeading icon={<Navigation size={16}/>} title="Driving modes" subtitle="SELECT A PROFILE"/><div className="mode-list mini"><ModeButton icon={<Radio size={17}/>} name="Remote" desc="Manual control" active={telemetry.mode === 'REMOTE'} onClick={() => sendCommand('MODE:REMOTE', 'Remote mode selected')}/><ModeButton icon={<Radar size={17}/>} name="Autonomous" desc="Obstacle response" active={telemetry.mode === 'AUTO'} onClick={() => sendCommand('MODE:AUTO', 'Autonomous mode selected')}/><ModeButton icon={<Scan size={17}/>} name="Line follow" desc="Track sensor" active={telemetry.mode === 'LINE'} onClick={() => sendCommand('MODE:LINE', 'Line-following mode selected')}/></div></div>
              </div>
            </section>
          )}

          <section className="bottom-strip">
            <div className="bottom-strip-title"><span className="strip-icon"><Activity size={15}/></span><div><strong>SYSTEM TELEMETRY</strong><small>LIVE VEHICLE DIAGNOSTICS</small></div></div>
            <div className="telemetry-item"><small>LEFT SENSOR</small><strong>{telemetry.left ?? '—'} <i>cm</i></strong></div>
            <div className="telemetry-item"><small>RIGHT SENSOR</small><strong>{telemetry.right ?? '—'} <i>cm</i></strong></div>
            <div className="telemetry-item"><small>LINE TRACK</small><strong>{telemetry.line || '—'}</strong></div>
            <div className="telemetry-item"><small>DATA SOURCE</small><strong>{connected ? 'HM-10 BLE' : demoMode ? 'DEMO' : 'OFFLINE'}</strong></div>
            <div className="updated-label"><span className="live-dot"/> UPDATED {new Date(telemetry.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
          </section>
          <footer className="footer"><span> NEXUS-X JARVIS <i>·</i> PROTOTYPE INTERFACE</span><span>LOCAL SAFETY LOGIC REQUIRED <Shield size={12}/></span></footer>
        </div>
      </main>

      {toast && <div className="toast"><Check size={15}/>{toast}<button onClick={() => setToast('')}><X size={14}/></button></div>}
    </div>
  );
}

function PanelHeading({ icon, title, subtitle }) {
  return <div className="panel-heading"><div className="panel-title-icon">{icon}</div><div><h2>{title}</h2><p>{subtitle}</p></div></div>;
}

function DrivePad({ onMove, onStop }) {
  const button = (direction, icon, className = '') => <button className={`drive-key ${className}`} onPointerDown={(event) => { event.preventDefault(); onMove(direction); }} onPointerUp={onStop} onPointerLeave={onStop} onContextMenu={(event) => event.preventDefault()} aria-label={`Move ${direction.toLowerCase()}`}>{icon}</button>;
  return <div className="drive-pad"><div className="drive-pad-top">{button('FWD', <ArrowUp size={23}/>, 'key-forward')}</div><div className="drive-pad-mid">{button('LEFT', <ArrowLeft size={22}/>)}<button className="drive-key key-stop" onClick={onStop}><Square size={17}/></button>{button('RIGHT', <ArrowRight size={22}/>)}</div><div className="drive-pad-bottom">{button('REV', <ArrowDown size={23}/>, 'key-reverse')}</div></div>;
}

function ModeButton({ icon, name, desc, active, onClick }) {
  return <button className={`mode-option ${active ? 'selected' : ''}`} onClick={onClick}><span className="mode-option-icon">{icon}</span><span className="mode-option-copy"><strong>{name}</strong><small>{desc}</small></span><span className="mode-radio">{active && <Check size={11}/>}</span></button>;
}

function VehicleQuickStatus({ telemetry, connected, demoMode }) {
  return <div className="panel-card quick-status"><PanelHeading icon={<Activity size={16}/>} title="Vehicle status" subtitle="LATEST TELEMETRY"/><div className="quick-status-list"><div><span>Front clearance</span><strong>{telemetry.front ?? '—'} cm</strong></div><div><span>Battery voltage</span><strong>{telemetry.battery?.toFixed?.(1) ?? '—'} V</strong></div><div><span>Driving profile</span><strong>{telemetry.mode}</strong></div><div><span>Connection</span><strong className={connected ? 'green-text' : 'amber-text'}>{connected ? 'BLE CONNECTED' : demoMode ? 'SIMULATION' : 'OFFLINE'}</strong></div></div></div>;
}

function AssistantPanel({ messages, input, setInput, onSubmit, onMic, listening, assistantState, speaking, setSpeaking, onScan, endRef }) {
  return <div className="panel-card chat-panel"><div className="chat-header"><PanelHeading icon={<Bot size={16}/>} title="JARVIS conversation" subtitle="VOICE + TEXT INTERFACE"/><div className="chat-header-actions"><button className={`icon-button ${speaking ? 'active' : ''}`} title="Toggle spoken responses" onClick={() => setSpeaking(!speaking)}>{speaking ? <Volume2 size={16}/> : <VolumeX size={16}/>}</button><button className="secondary-small" onClick={onScan}><Radar size={14}/> Scan</button></div></div><div className="chat-feed">{messages.map((message, index) => <div className={`chat-message ${message.role}`} key={`${message.time}-${index}`}><div className="chat-avatar">{message.role === 'assistant' ? <Bot size={16}/> : 'K'}</div><div className="chat-bubble-wrap"><div className="chat-meta">{message.role === 'assistant' ? 'JARVIS' : 'YOU'} <span>{message.time}</span></div><div className="chat-bubble">{message.text}</div></div></div>)}<div ref={endRef}/></div><form className="chat-composer" onSubmit={onSubmit}><button type="button" className={`mic-button ${listening ? 'listening' : ''}`} onClick={onMic} title={listening ? 'Stop listening' : 'Speak to JARVIS'}>{listening ? <MicOff size={18}/> : <Mic size={18}/>}</button><input value={input} onChange={(event) => setInput(event.target.value)} placeholder="Ask JARVIS about your vehicle…" aria-label="Message JARVIS"/><button className="send-button" type="submit" disabled={!input.trim()}><Send size={17}/></button></form><div className="chat-disclaimer"><Shield size={12}/> AI explanations use the latest received telemetry. Local Arduino safety logic remains in control.</div></div>;
}

createRoot(document.getElementById('root')).render(<App/>);
