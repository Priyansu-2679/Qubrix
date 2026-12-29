import { useMemo, useRef, useState } from "react";
import "./index.css";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { createWorker } from "tesseract.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const APPLIANCE_PRESETS = [
  { id: "ac", name: "Air Conditioner", watts: 1500, hours: 6, qty: 1 },
  { id: "fan", name: "Fan", watts: 75, hours: 10, qty: 3 },
  { id: "fridge", name: "Refrigerator", watts: 200, hours: 24, qty: 1 },
  { id: "tv", name: "Television", watts: 100, hours: 4, qty: 1 },
  { id: "led", name: "LED Bulb", watts: 9, hours: 6, qty: 6 },
  { id: "washer", name: "Washing Machine", watts: 500, hours: 1, qty: 1 },
  { id: "laptop", name: "Laptop", watts: 65, hours: 5, qty: 1 },
  { id: "pump", name: "Water Pump", watts: 750, hours: 0.5, qty: 1 }
];

const LEARN_TOPICS = [
  { title: "1 Unit (kWh)", summary: "1,000 watts used for one hour equals 1 kWh of energy.", prompt: "Explain one electricity unit in simple Telugu and English." },
  { title: "kW vs kWh", summary: "kW measures power; kWh measures energy used over time.", prompt: "Explain the difference between kW and kWh with a home example." },
  { title: "Single vs 3-Phase", summary: "The suitable connection depends on the connected load and provider rules.", prompt: "Explain single-phase and three-phase electricity connections." },
  { title: "Voltage fluctuation", summary: "Unexpected voltage changes can affect electrical appliances.", prompt: "Explain voltage fluctuation, its possible causes and safe next steps." },
  { title: "How meters work", summary: "An electricity meter records energy consumption, usually in kWh.", prompt: "Explain how a digital electricity meter records consumption." }
];

const BILL_QUESTIONS = [
  "Why is my bill high?",
  "What are FPPCA charges?",
  "What is electricity duty?",
  "How many units did I consume?",
  "Why is my bill different from last month?"
];

const NAV_TABS = [
  ["Home", "🏠"],
  ["Bills", "📄"],
  ["Load", "⚡"],
  ["Services", "👥"],
  ["Report", "🛡️"],
  ["Learn", "❓"]
];

const SERVICE_TYPES = [
  "Power outage", "Low voltage", "High voltage", "Meter problem",
  "Incorrect bill", "New connection information", "Other electricity issue"
];

function normalizeOcrText(raw) {
  return String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/[|]/g, " ")
    .replace(/[–—]/g, "-")
    .replace(/\bRs\.?\s*/gi, "₹ ")
    .replace(/\bINR\s*/gi, "₹ ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function parseNumber(value) {
  if (value === null || value === undefined || value === "" || value === "Not found") return null;
  const cleaned = String(value)
    .replace(/kWh|units?|₹|rs\.?|,/gi, "")
    .replace(/\s+/g, "")
    .trim();
  if (!cleaned || cleaned === "-") return null;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}

function maskConsumer(name) {
  if (!name || name === "Not found") return "Protected / not detected";
  return name
    .trim()
    .split(/\s+/)
    .map((part) =>
      part.length <= 1 ? "*" : `${part[0]}${"*".repeat(Math.min(part.length - 1, 4))}`
    )
    .join(" ");
}

function matchFirst(text, patterns) {
  for (const re of patterns) {
    const match = text.match(re);
    if (match?.[1]) {
      const val = match[1].replace(/\s+/g, " ").trim();
      if (val) return val;
    }
  }
  return "Not found";
}

function matchAmountAfterLabel(text, labelPatterns) {
  for (const label of labelPatterns) {
    const sameLine = new RegExp(
      `${label}[^\\n\\r]{0,45}?(?:[:\\-]|\\s)\\s*(-?₹?\\s*\\d[\\d,]*(?:\\.\\d{1,2})?)`,
      "i"
    );
    const m1 = text.match(sameLine);
    if (m1?.[1] && parseNumber(m1[1]) !== null) {
      return m1[1].replace(/\s+/g, " ").trim();
    }

    const nextLine = new RegExp(`${label}[^\\n\\r]*\\n\\s*(-?₹?\\s*\\d[\\d,]*(?:\\.\\d{1,2})?)`, "i");
    const m2 = text.match(nextLine);
    if (m2?.[1] && parseNumber(m2[1]) !== null) {
      return m2[1].replace(/\s+/g, " ").trim();
    }
  }
  return "Not found";
}

function matchReadingValue(text, labelPatterns) {
  for (const label of labelPatterns) {
    const sameLine = new RegExp(
      `${label}(?:\\s*\\([^)]*\\))?\\s*[:\\-]?\\s*(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s*(?:kWh|units?)?`,
      "i"
    );
    const m1 = text.match(sameLine);
    if (m1?.[1] && parseNumber(m1[1]) !== null) return m1[1];

    const nextLine = new RegExp(
      `${label}(?:\\s*\\([^)]*\\))?[^\\n]*\\n\\s*(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s*(?:kWh|units?)?`,
      "i"
    );
    const m2 = text.match(nextLine);
    if (m2?.[1] && parseNumber(m2[1]) !== null) return m2[1];
  }
  return "Not found";
}

function detectProvider(text) {
  const providers = [
    ["APEPDCL", /\bAPEPDCL\b|Eastern Power Distribution/i],
    ["APSPDCL", /\bAPSPDCL\b|Southern Power Distribution/i],
    ["APCPDCL", /\bAPCPDCL\b|Central Power Distribution/i],
    ["TSSPDCL / TGSPDCL", /\bT[GS]SPDCL\b/i],
    ["TSNPDCL / TGNPDCL", /\bT[GS]NPDCL\b/i],
    ["BESCOM", /\bBESCOM\b/i],
    ["TNEB / TANGEDCO", /\bTNEB\b|\bTANGEDCO\b/i],
    ["MSEDCL", /\bMSEDCL\b|Mahavitaran/i],
    ["Tata Power", /\bTata Power\b/i]
  ];
  for (const [name, re] of providers) {
    if (re.test(text)) return name;
  }
  return "Generic / Unknown DISCOM";
}

function extractBillDetails(rawText) {
  const text = normalizeOcrText(rawText);
  const provider = detectProvider(text);

  const consumerRaw = matchFirst(text, [
    new RegExp(
      `(?:consumer\\s*name|name\\s*of\\s*consumer|customer\\s*name|\\bname\\b)\\s*[:\\-]?\\s*([A-Z][A-Za-z .]{1,45}?)(?=\\s+(?:address|cat|category|load|phase|meter|consumer\\s*no)\\b|\\n|$)`,
      "i"
    )
  ]);

  const consumerNo = matchFirst(text, [
    /(?:consumer\s*(?:no|number|id)|service\s*(?:no|number)|account\s*(?:no|number)|ca\s*no|usc\s*no)\s*[:\-]?\s*([A-Z0-9-]{5,25})/i
  ]);

  const meterNo = matchFirst(text, [
    /(?:meter\s*(?:no|number|sl\.?\s*no)|mtr\s*no)\s*[:\-]?\s*([A-Z0-9-]{4,25})/i
  ]);

  const category = matchFirst(text, [
    /(?:cat(?:egory)?|tariff\s*cat)\s*[:\-]?\s*([A-Z0-9\-–]+(?:\s+[A-Za-z]+)?)/i
  ]);

  const loadKw = matchFirst(text, [
    /(?:sanctioned\s*load|contracted\s*load|connected\s*load|\bload\b)\s*[:\-]?\s*([\d.]+\s*(?:kW|kVA|HP)?)/i
  ]);

  const phase = matchFirst(text, [/(?:phase)\s*[:\-]?\s*([13][\s-]?phase|single|three)/i]);

  const billingDays = matchFirst(text, [
    /(?:billing\s*days|no\.?\s*of\s*days|days)\s*[:\-]?\s*(\d{1,3})/i
  ]);

  const prevReading = matchReadingValue(text, [
    "prev(?:ious)?\\s*(?:meter\\s*)?read(?:ing)?",
    "initial\\s*reading",
    "opening\\s*reading"
  ]);

  const currReading = matchReadingValue(text, [
    "curr(?:ent)?\\s*(?:meter\\s*)?read(?:ing)?",
    "present\\s*reading",
    "final\\s*reading",
    "closing\\s*reading"
  ]);

  const units = matchReadingValue(text, [
    "total\\s*units\\s*consumed",
    "units\\s*consumed",
    "net\\s*consumption",
    "consumption",
    "total\\s*units",
    "billed\\s*units",
    "kwh"
  ]);

  const energyCharges = matchAmountAfterLabel(text, [
    "energy\\s*charges?(?:\\s*\\([^)]*\\))?",
    "\\bec\\b"
  ]);

  const fixedCharges = matchAmountAfterLabel(text, [
    "(?:customer\\s*/?\\s*)?fixed\\s*charges?",
    "customer\\s*charges?",
    "\\bfc\\b"
  ]);

  const electricityDuty = matchAmountAfterLabel(text, [
    "electricity\\s*duty(?:\\s*\\([^)]*\\))?",
    "\\bed\\b"
  ]);

  const fppcaCharges = matchAmountAfterLabel(text, [
    "fppca(?:\\s*charges?)?(?:\\s*\\([^)]*\\))?",
    "fuel\\s*(?:cost\\s*)?adjustment"
  ]);

  const surchargeArrears = matchAmountAfterLabel(text, [
    "surcharge\\s*/?\\s*arrears?",
    "arrears?",
    "late\\s*fee",
    "penalty"
  ]);

  const subsidyRebate = matchAmountAfterLabel(text, [
    "(?:government\\s*)?subsidy\\s*/?\\s*rebate",
    "subsidy",
    "rebate"
  ]);

  const otherChargesRaw = matchAmountAfterLabel(text, [
    "other\\s*charges?",
    "meter\\s*rent",
    "tax"
  ]);

  const amount = matchAmountAfterLabel(text, [
    "net\\s*payable\\s*amount",
    "net\\s*amount\\s*payable",
    "total\\s*payable",
    "amount\\s*payable",
    "net\\s*amount",
    "total\\s*current\\s*month\\s*charges",
    "bill\\s*amount"
  ]);

  const dueDate = matchFirst(text, [
    /(?:pay\s*before(?:\s*due\s*date)?|due\s*date)\s*[:\-]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i
  ]);

  const billMonth = matchFirst(text, [
    /(?:bill\s*month|billing\s*period|month)\s*[:\-]?\s*([A-Za-z]{3,9}\s*\d{4}|\d{1,2}[/-]\d{4})/i
  ]);

  const extraChargesSum = [
    parseNumber(electricityDuty),
    parseNumber(fppcaCharges),
    parseNumber(surchargeArrears),
    parseNumber(otherChargesRaw)
  ]
    .filter((v) => v !== null)
    .reduce((a, b) => a + b, 0);

  const prevNum = parseNumber(prevReading);
  const currNum = parseNumber(currReading);

  return {
    provider,
    billMonth,
    consumerNo,
    consumerMasked: maskConsumer(consumerRaw),
    meterNo,
    category,
    loadKw,
    phase,
    billingDays,
    prevReading,
    currReading,
    units,
    readingDifference: prevNum !== null && currNum !== null ? Number((currNum - prevNum).toFixed(2)) : null,
    energyCharges,
    fixedCharges,
    electricityDuty,
    fppcaCharges,
    surchargeArrears,
    subsidyRebate,
    otherCharges:
      otherChargesRaw !== "Not found"
        ? otherChargesRaw
        : extraChargesSum > 0
          ? extraChargesSum.toFixed(2)
          : "Not found",
    amount,
    dueDate
  };
}

function analyzeBill(bill, previousBill = null) {
  if (!bill?.details) {
    return { findings: [], effectiveRate: null, unitDelta: null, amountDelta: null, confidence: "Low" };
  }

  const d = bill.details;
  const findings = [];

  const units = parseNumber(d.units);
  const prev = parseNumber(d.prevReading);
  const curr = parseNumber(d.currReading);
  const amount = parseNumber(d.amount);
  const ec = parseNumber(d.energyCharges);
  const fc = parseNumber(d.fixedCharges);
  const ed = parseNumber(d.electricityDuty);
  const fppca = parseNumber(d.fppcaCharges);
  const arrears = parseNumber(d.surchargeArrears);
  const subsidy = parseNumber(d.subsidyRebate);

  let extractedCount = 0;
  for (const key of ["units", "amount", "energyCharges", "fixedCharges", "prevReading", "currReading"]) {
    if (parseNumber(d[key]) !== null) extractedCount += 1;
  }
  const confidence = extractedCount >= 5 ? "High" : extractedCount >= 3 ? "Medium" : "Low";

  if (units === null) findings.push("Units consumed could not be confidently extracted. Check the original bill.");
  if (amount === null) findings.push("Total payable amount was not detected.");

  if (prev !== null && curr !== null) {
    if (curr < prev) {
      findings.push("Current meter reading is lower than the previous reading. Verify the readings and meter details.");
    } else if (units !== null) {
      const diff = curr - prev;
      if (Math.abs(diff - units) > Math.max(2, units * 0.05)) {
        findings.push(
          `Meter reading difference (${diff.toFixed(1)}) does not closely match the extracted units (${units.toFixed(1)}).`
        );
      }
    }
  }

  const knownParts = [ec, fc, ed, fppca, arrears].filter((v) => v !== null);
  if (amount !== null && knownParts.length >= 2) {
    const sub = subsidy ?? 0;
    const sum = knownParts.reduce((a, b) => a + b, 0) - Math.abs(sub);
    if (Math.abs(amount - sum) > 3) {
      findings.push(
        `Charge sum (₹${sum.toFixed(2)}) differs from payable amount (₹${amount.toFixed(2)}). Check slabs, taxes, or arrears.`
      );
    }
  }

  const effectiveRate =
    units && units > 0 && amount !== null ? Number((amount / units).toFixed(2)) : null;
  if (effectiveRate !== null && effectiveRate > 12) {
    findings.push(`Effective cost is high at ₹${effectiveRate}/unit; verify fixed charges, load penalty, or tariff category.`);
  }

  let unitDelta = null;
  let amountDelta = null;
  if (previousBill?.details) {
    const prevUnits = parseNumber(previousBill.details.units);
    const prevAmt = parseNumber(previousBill.details.amount);
    if (units !== null && prevUnits !== null) unitDelta = Number((units - prevUnits).toFixed(1));
    if (amount !== null && prevAmt !== null) amountDelta = Number((amount - prevAmt).toFixed(2));
    if (unitDelta !== null && prevUnits && unitDelta / prevUnits > 0.25) {
      findings.push(`Usage jumped ${unitDelta > 0 ? "+" : ""}${unitDelta} units compared with the previous bill.`);
    }
  }

  if (!findings.length) {
    findings.push("No obvious inconsistency was detected in the fields extracted. This is not an official bill verification.");
  }

  return { findings, effectiveRate, unitDelta, amountDelta, confidence };
}

function buildLocalExplanation(question, latestBill, previousBill, telugu) {
  const q = question.toLowerCase();
  const units = latestBill?.details.units ?? "N/A";
  const amount = latestBill?.details.amount ?? "N/A";

  if (q.includes("fppca")) {
    return telugu
      ? "FPPCA అనేది విద్యుత్ కొనుగోలు మరియు ఇంధన ఖర్చుల మార్పులకు సంబంధించిన సర్దుబాటు ఛార్జీ."
      : "FPPCA is an adjustment related to changes in fuel and power-purchase costs. The applicable amount depends on the bill and current tariff rules.";
  }
  if (q.includes("duty")) {
    return telugu
      ? "Electricity Duty అంటే విద్యుత్ వినియోగానికి సంబంధించి వర్తించే ప్రభుత్వ సుంకం."
      : "Electricity Duty is a government levy associated with electricity consumption. Its exact calculation depends on applicable state rules.";
  }
  if (q.includes("different") || q.includes("last month")) {
    if (latestBill && previousBill) {
      const currentUnits = parseNumber(latestBill.details.units);
      const oldUnits = parseNumber(previousBill.details.units);
      const currentAmount = parseNumber(latestBill.details.amount);
      const oldAmount = parseNumber(previousBill.details.amount);
      if (currentUnits === null || oldUnits === null || currentAmount === null || oldAmount === null) {
        return "I could not compare all values because one or more bill fields were not extracted.";
      }
      const unitChange = currentUnits - oldUnits;
      const amountChange = currentAmount - oldAmount;
      return `Compared with the other uploaded bill, consumption changed by ${unitChange >= 0 ? "+" : ""}${unitChange.toFixed(1)} units and the amount changed by ${amountChange >= 0 ? "+" : ""}₹${amountChange.toFixed(2)}.`;
    }
    return "Upload two bills in the Bills section to compare their extracted units and payable amounts.";
  }
  if (q.includes("unit")) {
    return telugu
      ? `మీరు అప్‌లోడ్ చేసిన తాజా బిల్లులో ${units} యూనిట్లు నమోదయ్యాయి.`
      : `Your latest uploaded bill shows ${units} units consumed. Please verify this against the original bill.`;
  }
  return telugu
    ? `తాజా బిల్లులో గుర్తించిన మొత్తం ₹${amount}, వినియోగం ${units} యూనిట్లు.`
    : `The latest bill shows ₹${amount} and ${units} units. A higher bill can result from increased consumption, tariff slabs, billing days or additional charges.`;
}

function cleanAIResponse(text) {
  return String(text || "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\*\*(.*?)\*\*/gs, "$1")
    .replace(/__(.*?)__/gs, "$1")
    .replace(/\*(.*?)\*/gs, "$1")
    .replace(/_(.*?)_/gs, "$1")
    .replace(/~~(.*?)~~/gs, "$1")
    .replace(/```[\w]*\n?/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function App() {
  const [language, setLanguage] = useState("English");
  const [tab, setTab] = useState("Home");
  const [voltage, setVoltage] = useState(230);
  const [tariffRate, setTariffRate] = useState(5.5);
  const [days, setDays] = useState(30);
  const [appliances, setAppliances] = useState(APPLIANCE_PRESETS);
  const [customName, setCustomName] = useState("");
  const [customWatts, setCustomWatts] = useState(120);
  const [bills, setBills] = useState([]);
  const [compareIdx, setCompareIdx] = useState([0, 1]);
  const [readingBill, setReadingBill] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [voiceState, setVoiceState] = useState("idle");
  const [liveTranscript, setLiveTranscript] = useState("");
  const [textInput, setTextInput] = useState("");
  const [messages, setMessages] = useState([{
    role: "assistant",
    text: "Hi, I'm DARM AI. Ask about your electricity bill, power usage, complaints or electricity services."
  }]);
  const [complaintNote, setComplaintNote] = useState("");
  const [complaintType, setComplaintType] = useState(SERVICE_TYPES[0]);
  const [complaintLocation, setComplaintLocation] = useState("");
  const [complaintDescription, setComplaintDescription] = useState("");
  const [complaintContact, setComplaintContact] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [serviceQuestion, setServiceQuestion] = useState("");
  const recognitionRef = useRef(null);

  const telugu = language === "తెలుగు";
  const totalWatts = appliances.reduce((sum, a) => sum + (Number(a.watts) || 0) * (Number(a.qty) || 0), 0);
  const totalAmps = Number(voltage) > 0 ? totalWatts / Number(voltage) : 0;
  const dailyKwh = appliances.reduce((sum, a) => sum + ((Number(a.watts) || 0) * (Number(a.hours) || 0) * (Number(a.qty) || 0)) / 1000, 0);
  const monthlyKwh = dailyKwh * (Number(days) || 30);
  const estimatedCost = monthlyKwh * (Number(tariffRate) || 0);
  const latestBill = bills[bills.length - 1];
  const billA = bills[compareIdx[0]];
  const billB = bills[compareIdx[1]];

  const applianceBreakdown = useMemo(() => appliances.map((a) => {
    const daily = (Number(a.watts) * Number(a.hours) * Number(a.qty)) / 1000;
    return { ...a, daily, monthly: daily * (Number(days) || 30), cost: daily * (Number(days) || 30) * (Number(tariffRate) || 0) };
  }).sort((a, b) => b.monthly - a.monthly), [appliances, days, tariffRate]);

  async function askAI(prompt, extraContext = "") {
    const response = await fetch("http://localhost:3001/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language, message: `${extraContext}\n\nUser request: ${prompt}` })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "AI request failed");
    return cleanAIResponse(data.reply) || "I could not generate an answer.";
  }

  function speak(text) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    setVoiceState("speaking");
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = telugu ? "te-IN" : "en-IN";
    utterance.rate = 0.98;
    const voices = window.speechSynthesis.getVoices();
    const selectedVoice = voices.find((voice) =>
      telugu ? voice.lang.toLowerCase().startsWith("te") : voice.lang.toLowerCase().startsWith("en")
    );
    if (selectedVoice) utterance.voice = selectedVoice;
    utterance.onend = () => setVoiceState("idle");
    utterance.onerror = () => setVoiceState("idle");
    window.speechSynthesis.speak(utterance);
  }

  async function sendQuestion(question, openModal = false) {
    const trimmed = question.trim();
    if (!trimmed) return;
    if (openModal) setVoiceModalOpen(true);
    setMessages((previous) => [...previous, { role: "user", text: trimmed }]);
    setTextInput("");
    setVoiceState("thinking");

    const billContext = latestBill
      ? `Latest uploaded bill (${latestBill.details.provider}): units=${latestBill.details.units}, amount=${latestBill.details.amount}, EC=${latestBill.details.energyCharges}, FC=${latestBill.details.fixedCharges}, ED=${latestBill.details.electricityDuty}, FPPCA=${latestBill.details.fppcaCharges}, previous reading=${latestBill.details.prevReading}, current reading=${latestBill.details.currReading}, due date=${latestBill.details.dueDate}.`
      : "No electricity bill has been uploaded.";
    const context = `${billContext}\nEstimated appliance load=${totalWatts} W; estimated current=${totalAmps.toFixed(2)} A at ${voltage} V; estimated monthly appliance consumption=${monthlyKwh.toFixed(2)} kWh.`;

    try {
      const reply = await askAI(trimmed, context);
      setMessages((previous) => [...previous, { role: "assistant", text: reply }]);
      speak(reply);
    } catch (err) {
      const previousBill = bills.length > 1 ? bills[bills.length - 2] : null;
      const reply = buildLocalExplanation(trimmed, latestBill, previousBill, telugu);
      setMessages((previous) => [...previous, { role: "assistant", text: `${reply}\n\n(AI connection unavailable: ${err.message})` }]);
      speak(reply);
    }
  }

  function startVoice() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError("Speech recognition is not available in this browser. Try Chrome or Edge.");
      setVoiceModalOpen(true);
      return;
    }
    window.speechSynthesis?.cancel();
    recognitionRef.current?.stop();
    setVoiceModalOpen(true);
    setVoiceState("listening");
    setLiveTranscript("");

    const recognition = new SpeechRecognition();
    recognitionRef.current = recognition;
    recognition.lang = telugu ? "te-IN" : "en-IN";
    recognition.interimResults = true;
    recognition.continuous = false;
    let finalText = "";

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += transcript;
        else interim += transcript;
      }
      setLiveTranscript((finalText + interim).trim());
    };
    recognition.onerror = (event) => {
      setVoiceState("idle");
      setError(`Microphone error: ${event.error}`);
    };
    recognition.onend = () => {
      const question = finalText.trim();
      if (!question) {
        setVoiceState("idle");
        return;
      }
      if (question.toLowerCase().includes("switch to telugu")) {
        setLanguage("తెలుగు");
        setVoiceState("idle");
        return;
      }
      if (question.toLowerCase().includes("switch to english")) {
        setLanguage("English");
        setVoiceState("idle");
        return;
      }
      sendQuestion(question, true);
    };
    recognition.start();
  }

  async function extractTextFromFile(file) {
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      const worker = await createWorker("eng");
      try {
        return (await worker.recognize(file)).data.text || "";
      } finally {
        await worker.terminate();
      }
    }

    const data = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data }).promise;
    let output = "";
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      setStatus(`Reading PDF page ${pageNumber}/${pdf.numPages}...`);
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      let pageText = content.items.map((item) => item.str).join(" ");
      if (pageText.trim().length < 25) {
        setStatus(`Scanned PDF detected — OCR page ${pageNumber}/${pdf.numPages}...`);
        const viewport = page.getViewport({ scale: 1.8 });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        const worker = await createWorker("eng");
        try {
          pageText = (await worker.recognize(canvas)).data.text || "";
        } finally {
          await worker.terminate();
        }
      }
      output += `\n${pageText}`;
    }
    return output;
  }

  async function handleBillUpload(event) {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;
    setReadingBill(true);
    setError("");
    for (const file of files) {
      try {
        if (file.size > 12 * 1024 * 1024) throw new Error("File is larger than 12 MB.");
        setStatus(`Extracting ${file.name}...`);
        const text = await extractTextFromFile(file);
        const details = extractBillDetails(text);
        if (Object.values(details).every((value) => value === "Not found" || value === null)) {
          throw new Error("No recognizable bill fields found. Try a clearer image or text-based PDF.");
        }
        setBills((previous) => {
          const next = [...previous, { id: `${Date.now()}-${Math.random()}`, name: file.name, details, uploadedAt: new Date().toISOString() }];
          if (next.length >= 2) setCompareIdx([next.length - 2, next.length - 1]);
          return next;
        });
      } catch (err) {
        setError(`${file.name}: ${err.message}`);
      }
    }
    setReadingBill(false);
    setStatus("");
    event.target.value = "";
  }

  function addCustomAppliance(event) {
    event.preventDefault();
    if (!customName.trim()) return;
    const watts = Number(customWatts);
    if (!Number.isFinite(watts) || watts <= 0) {
      setError("Enter a valid appliance wattage greater than zero.");
      return;
    }
    setAppliances((previous) => [...previous, {
      id: `custom-${Date.now()}`, name: customName.trim(), watts, hours: 2, qty: 1
    }]);
    setCustomName("");
    setError("");
  }

  function updateAppliance(index, field, value) {
    setAppliances((previous) => previous.map((item, i) =>
      i === index ? { ...item, [field]: Math.max(0, Number(value) || 0) } : item
    ));
  }

  function removeAppliance(id) {
    setAppliances((previous) => previous.filter((item) => item.id !== id));
  }

  function comparisonText() {
    if (!billA || !billB) return "Upload and select two bills to compare.";
    const oldUnits = parseNumber(billA.details.units);
    const newUnits = parseNumber(billB.details.units);
    const oldAmount = parseNumber(billA.details.amount);
    const newAmount = parseNumber(billB.details.amount);
    const unitChange = oldUnits !== null && newUnits !== null ? newUnits - oldUnits : null;
    const amountChange = oldAmount !== null && newAmount !== null ? newAmount - oldAmount : null;
    return `Comparison: ${billA.name} → ${billB.name}. Units change: ${unitChange === null ? "not available" : `${unitChange >= 0 ? "+" : ""}${unitChange.toFixed(1)} units`}. Amount change: ${amountChange === null ? "not available" : `${amountChange >= 0 ? "+" : ""}₹${amountChange.toFixed(2)}`}.`;
  }

  async function runBillDetective() {
    if (!latestBill) {
      setError("Upload an electricity bill first.");
      return;
    }
    const prev = bills.length > 1 ? bills[bills.length - 2] : null;
    const analysis = analyzeBill(latestBill, prev);
    const context = `Analyze this extracted electricity bill data: ${JSON.stringify(latestBill.details)}. Local checks: ${analysis.findings.join("; ")}. Effective rate: ${analysis.effectiveRate ?? "N/A"}.`;
    setStatus("DARM AI is analyzing your bill...");
    try {
      const reply = await askAI("Act as an electricity bill detective. Explain this bill in simple terms and list checks the consumer should make.", context);
      setMessages((previous) => [...previous, { role: "assistant", text: reply }]);
      setTab("Home");
      setVoiceModalOpen(false);
      setStatus("");
    } catch (err) {
      setError(`Bill analysis failed: ${err.message}`);
      setStatus("");
    }
  }

  async function generateComplaint() {
    if (!complaintDescription.trim() || !complaintLocation.trim()) {
      setError("Enter the issue description and affected location.");
      return;
    }
    setStatus("Preparing your complaint draft...");
    setError("");
    const prompt = `Draft a clear, polite electricity-service complaint in ${language}. Category: ${complaintType}. Location: ${complaintLocation}. Issue details: ${complaintDescription}. Contact details supplied: ${complaintContact || "Not supplied"}. Reference number: ${referenceNumber || "Not provided"}.`;
    try {
      const reply = await askAI(prompt, "Prepare a citizen complaint draft.");
      setComplaintNote(reply);
      setStatus("Complaint draft prepared.");
      setTab("Report");
    } catch (err) {
      setError(`Could not prepare complaint: ${err.message}`);
      setStatus("");
    }
  }

  async function askServiceGuide() {
    if (!serviceQuestion.trim()) return;
    await sendQuestion(`Explain the official process and documents usually required for this electricity service: ${serviceQuestion}.`);
    setServiceQuestion("");
    setTab("Home");
  }

  function downloadReport() {
    const prev = bills.length > 1 ? bills[bills.length - 2] : null;
    const findings = latestBill ? analyzeBill(latestBill, prev).findings : ["No bill uploaded."];
    const lines = [
      "DARM AI - ELECTRICITY REPORT",
      `Generated: ${new Date().toLocaleString()}`,
      "",
      `Combined load: ${totalWatts} W | Current: ${totalAmps.toFixed(2)} A at ${voltage} V`,
      `Monthly energy: ${monthlyKwh.toFixed(2)} kWh | Est. Cost: Rs. ${estimatedCost.toFixed(2)}`,
      "",
      "BILL CHECKS",
      ...findings.map((finding) => `- ${finding}`),
      "",
      "COMPLAINT DRAFT",
      complaintNote || "No complaint draft prepared."
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "darm-ai-electricity-report.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  const serviceDraft = `Electricity issue: ${complaintType}\nLocation: ${complaintLocation}\nDescription: ${complaintDescription}\nReference number: ${referenceNumber || "Not provided"}`;
  const loadRatio = Math.min(1, totalWatts / 6000);
  const strokeDashoffset = 251.2 - loadRatio * 251.2;

  return (
    <div className="vv-shell">
      <aside className="vv-sidebar">
        <div className="vv-brand">
          <div className="vv-bolt-icon">⚡</div>
          <h2>DARM <span>AI</span></h2>
          <p>Your Electricity Assistant</p>
        </div>

        <nav className="vv-side-nav">
          {NAV_TABS.map(([id, icon]) => (
            <button key={id} className={`vv-nav-btn ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>
              <span className="vv-nav-icon">{icon}</span>
              <span>{id}</span>
            </button>
          ))}
        </nav>

        <div className="vv-side-footer">
          <p className="vv-tagline">
            Smart<br /><span>Electricity</span><br />for a Better<br />Tomorrow
          </p>
        </div>
      </aside>

      <div className="vv-content-wrap">
        <header className="vv-topbar">
          <div className="vv-top-links">
            <button className={tab === "Home" ? "active" : ""} onClick={() => setTab("Home")}>🏠 Home</button>
            <button className={tab === "Services" ? "active" : ""} onClick={() => setTab("Services")}>⭐ Features</button>
            <button className={tab === "Learn" ? "active" : ""} onClick={() => setTab("Learn")}>❓ Help</button>
          </div>

          <div className="vv-top-actions">
            <button className="vv-lang-btn" onClick={() => setLanguage(telugu ? "English" : "తెలుగు")}>
              🌐 {telugu ? "తెలుగు" : "English"} ▾
            </button>
            <button className="vv-ask-btn" onClick={startVoice}>
              Ask DARM AI ✨
            </button>
          </div>
        </header>

        {(status || error) && (
          <div className={`vv-alert ${error ? "err" : ""}`}>{error || status}</div>
        )}

        <div className="vv-workspace">
          <main className="vv-main">
            {tab === "Home" && (
              <>
                <section className="vv-hero">
                  <div className="vv-hero-title">
                    <h1>Electricity <span>Hub</span></h1>
                    <p className="vv-hero-sub">Ask &nbsp;•&nbsp; Learn &nbsp;•&nbsp; Manage</p>
                  </div>

                  <div className="vv-voice-stage" onClick={startVoice} role="button" tabIndex={0}>
                    <div className={`vv-orb-ring ${voiceState}`}>
                      <div className="vv-orb-inner">🎙️</div>
                    </div>
                    <h3>{telugu ? "మాట్లాడటానికి నొక్కండి" : "Tap to speak with DARM AI"}</h3>
                    <p>Telugu • English voice &nbsp;|&nbsp; Bill detective &nbsp;|&nbsp; Citizen electricity services</p>
                  </div>

                  <div className="vv-chips-row">
                    {BILL_QUESTIONS.slice(0, 3).map((question) => (
                      <button key={question} className="vv-chip" onClick={() => sendQuestion(question, true)}>
                        {question}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="vv-services-section">
                  <h4 className="vv-section-heading">⭐ Our Services</h4>
                  <div className="vv-service-cards">
                    <div className="vv-scard purple" onClick={() => setTab("Bills")}>
                      <div className="vv-scard-icon">📄</div>
                      <h5>Bill Analysis</h5>
                      <p>Understand your bill in simple words</p>
                      <span className="vv-arrow">→</span>
                    </div>
                    <div className="vv-scard green" onClick={() => setTab("Services")}>
                      <div className="vv-scard-icon">🎧</div>
                      <h5>Raise Complaint</h5>
                      <p>Get support for any issue</p>
                      <span className="vv-arrow">→</span>
                    </div>
                    <div className="vv-scard orange" onClick={() => sendQuestion("What are FPPCA charges?", true)}>
                      <div className="vv-scard-icon">ℹ️</div>
                      <h5>FPPCA Charges</h5>
                      <p>Learn about extra charges</p>
                      <span className="vv-arrow">→</span>
                    </div>
                    <div className="vv-scard blue" onClick={() => setTab("Load")}>
                      <div className="vv-scard-icon">⚡</div>
                      <h5>Load Calculator</h5>
                      <p>Calculate appliance power usage</p>
                      <span className="vv-arrow">→</span>
                    </div>
                    <div className="vv-scard teal" onClick={() => setTab("Learn")}>
                      <div className="vv-scard-icon">❓</div>
                      <h5>FAQs</h5>
                      <p>Find answers to common questions</p>
                      <span className="vv-arrow">→</span>
                    </div>
                  </div>
                </section>

                <section className="vv-glass-panel vv-chat-box">
                  <h3>Chat with DARM AI</h3>
                  <div className="vv-chat-feed">
                    {messages.map((message, index) => (
                      <div key={index} className={`vv-msg ${message.role}`}>{message.text}</div>
                    ))}
                  </div>
                  <form className="vv-chat-form" onSubmit={(event) => { event.preventDefault(); sendQuestion(textInput); }}>
                    <input
                      value={textInput}
                      onChange={(event) => setTextInput(event.target.value)}
                      placeholder={telugu ? "విద్యుత్ సందేహం అడగండి..." : "Ask about bills, power cuts, voltage..."}
                    />
                    <button type="submit">Send</button>
                  </form>
                </section>

                <div className="vv-bottom-bar">
                  <div><span className="dot green">✓</span> <div><strong>24x7 Available</strong><small>Anytime, Anywhere</small></div></div>
                  <div><span className="dot yellow">⚡</span> <div><strong>Smart Assistance</strong><small>in Telugu & English</small></div></div>
                  <div><span className="dot green">🌿</span> <div><strong>Go Green</strong><small>Save Energy</small></div></div>
                </div>
              </>
            )}

            {tab === "Bills" && (
              <section className="vv-stack">
                <label className="vv-upload-drop">
                  <span>{readingBill ? "Scanning bill..." : "☁️ + Upload Bill (PDF, JPG, PNG, Screenshot)"}</span>
                  <input type="file" accept=".pdf,image/png,image/jpeg,image/webp" multiple onChange={handleBillUpload} disabled={readingBill} hidden />
                </label>
                <div className="vv-chips-row">
                  {BILL_QUESTIONS.map((q) => (
                    <button key={q} className="vv-chip" onClick={() => sendQuestion(q, true)}>{q}</button>
                  ))}
                </div>
                {bills.map((bill, index) => {
                  const prevBill = index > 0 ? bills[index - 1] : null;
                  const analysis = analyzeBill(bill, prevBill);
                  return (
                    <div key={bill.id} className="vv-glass-panel">
                      <div className="vv-row-between">
                        <h3>{bill.name} <small className="vv-muted">({bill.details.provider})</small></h3>
                        <span className="vv-badge">₹{bill.details.amount} • {analysis.confidence}</span>
                      </div>
                      <div className="vv-kv-grid">
                        <div><span>Consumer</span><strong>{bill.details.consumerMasked}</strong></div>
                        <div><span>Consumer No</span><strong>{bill.details.consumerNo}</strong></div>
                        <div><span>Meter No</span><strong>{bill.details.meterNo}</strong></div>
                        <div><span>Category / Load</span><strong>{bill.details.category} / {bill.details.loadKw}</strong></div>
                        <div><span>Readings</span><strong>{bill.details.prevReading} → {bill.details.currReading}</strong></div>
                        <div><span>Units</span><strong>{bill.details.units}</strong></div>
                        <div><span>Energy</span><strong>{bill.details.energyCharges}</strong></div>
                        <div><span>Fixed</span><strong>{bill.details.fixedCharges}</strong></div>
                        <div><span>Duty (ED)</span><strong>{bill.details.electricityDuty}</strong></div>
                        <div><span>FPPCA</span><strong>{bill.details.fppcaCharges}</strong></div>
                        <div><span>Arrears</span><strong>{bill.details.surchargeArrears}</strong></div>
                        <div><span>Due date</span><strong>{bill.details.dueDate}</strong></div>
                        {analysis.effectiveRate !== null && (
                          <div><span>Effective Rate</span><strong>₹{analysis.effectiveRate}/unit</strong></div>
                        )}
                      </div>
                      <h4>Automatic checks</h4>
                      <ul className="vv-list">{analysis.findings.map((finding, i) => <li key={i}>{finding}</li>)}</ul>
                      {index === bills.length - 1 && (
                        <button className="vv-primary-btn" onClick={runBillDetective}>Run AI Bill Detective</button>
                      )}
                    </div>
                  );
                })}
                {bills.length >= 2 && (
                  <div className="vv-glass-panel">
                    <h3>Bill Comparison</h3>
                    <div className="vv-inline-form">
                      <select value={compareIdx[0]} onChange={(e) => setCompareIdx([Number(e.target.value), compareIdx[1]])}>
                        {bills.map((bill, index) => <option key={bill.id} value={index}>Bill A: {bill.name}</option>)}
                      </select>
                      <select value={compareIdx[1]} onChange={(e) => setCompareIdx([compareIdx[0], Number(e.target.value)])}>
                        {bills.map((bill, index) => <option key={bill.id} value={index}>Bill B: {bill.name}</option>)}
                      </select>
                    </div>
                    <p className="vv-muted">{comparisonText()}</p>
                  </div>
                )}
              </section>
            )}

            {tab === "Load" && (
              <section className="vv-stack">
                <div className="vv-glass-panel vv-summary-strip">
                  <div><small>TOTAL LOAD</small><strong>{totalWatts} W</strong></div>
                  <div><small>EST. CURRENT</small><strong>{totalAmps.toFixed(2)} A</strong></div>
                  <div><small>DAILY</small><strong>{dailyKwh.toFixed(2)} kWh</strong></div>
                  <div><small>MONTHLY</small><strong>{monthlyKwh.toFixed(1)} kWh</strong></div>
                  <div><small>EST. COST</small><strong>₹{estimatedCost.toFixed(0)}</strong></div>
                </div>
                <div className="vv-glass-panel vv-inline-form">
                  <label>Voltage (V)<input type="number" min="1" value={voltage} onChange={(e) => setVoltage(e.target.value)} /></label>
                  <label>Rate (₹/kWh)<input type="number" min="0" step="0.1" value={tariffRate} onChange={(e) => setTariffRate(e.target.value)} /></label>
                  <label>Days<input type="number" min="1" max="31" value={days} onChange={(e) => setDays(e.target.value)} /></label>
                </div>
                <form className="vv-glass-panel vv-inline-form" onSubmit={addCustomAppliance}>
                  <input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Add appliance (e.g. Inverter)" />
                  <input type="number" min="1" value={customWatts} onChange={(e) => setCustomWatts(e.target.value)} placeholder="Watts" />
                  <button className="vv-primary-btn" type="submit">Add</button>
                </form>
                {appliances.map((appliance, index) => (
                  <div key={appliance.id} className="vv-glass-panel vv-app-row">
                    <div>
                      <strong>{appliance.name}</strong>
                      <small className="vv-block">{appliance.watts} W • {(appliance.watts * appliance.hours * appliance.qty / 1000 * (Number(days) || 30)).toFixed(2)} kWh/mo</small>
                    </div>
                    <div className="vv-qty-group">
                      <label>Qty<input type="number" min="0" value={appliance.qty} onChange={(e) => updateAppliance(index, "qty", e.target.value)} /></label>
                      <label>Hrs<input type="number" min="0" max="24" step="0.5" value={appliance.hours} onChange={(e) => updateAppliance(index, "hours", e.target.value)} /></label>
                      <button className="vv-remove-btn" onClick={() => removeAppliance(appliance.id)}>×</button>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {tab === "Services" && (
              <section className="vv-stack">
                <div className="vv-glass-panel vv-form-stack">
                  <h3>Electricity Complaint Assistant</h3>
                  <label>Category
                    <select value={complaintType} onChange={(e) => setComplaintType(e.target.value)}>
                      {SERVICE_TYPES.map((type) => <option key={type}>{type}</option>)}
                    </select>
                  </label>
                  <label>Location
                    <input value={complaintLocation} onChange={(e) => setComplaintLocation(e.target.value)} placeholder="Enter your area" />
                  </label>
                  <label>Description
                    <textarea rows={4} value={complaintDescription} onChange={(e) => setComplaintDescription(e.target.value)} placeholder="Explain what happened..." />
                  </label>
                  <label>Reference Number (optional)
                    <input value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} placeholder="e.g. Service / Complaint Ref #" />
                  </label>
                  <label>Contact (optional)
                    <input value={complaintContact} onChange={(e) => setComplaintContact(e.target.value)} placeholder="Optional" />
                  </label>
                  <button className="vv-primary-btn" onClick={generateComplaint}>Generate Complaint Draft</button>
                </div>
                <div className="vv-glass-panel vv-form-stack">
                  <h3>Electricity Services Guide</h3>
                  <input value={serviceQuestion} onChange={(e) => setServiceQuestion(e.target.value)} placeholder="e.g. Documents for a new connection" />
                  <button className="vv-primary-btn" onClick={askServiceGuide}>Ask DARM AI</button>
                </div>
              </section>
            )}

            {tab === "Report" && (
              <section className="vv-stack">
                <div className="vv-glass-panel vv-form-stack">
                  <h3>Electricity Summary & Complaint Draft</h3>
                  <p className="vv-muted">Estimated load: {totalWatts} W ({totalAmps.toFixed(2)} A) • {monthlyKwh.toFixed(1)} kWh/month.</p>
                  <textarea rows={6} value={complaintNote} onChange={(e) => setComplaintNote(e.target.value)} placeholder="Complaint draft..." />
                  <button className="vv-primary-btn" onClick={downloadReport}>Download Report (.TXT)</button>
                </div>
                <div className="vv-glass-panel">
                  <h3>Preview</h3>
                  <pre className="vv-pre">{serviceDraft}</pre>
                </div>
              </section>
            )}

            {tab === "Learn" && (
              <section className="vv-stack">
                <div className="vv-glass-panel">
                  <h3>Electricity Saving Advisor</h3>
                  <button className="vv-primary-btn" onClick={() => sendQuestion(
                    `Suggest practical ways to reduce household electricity use based on: ${applianceBreakdown.map((item) => `${item.name}: ${item.monthly.toFixed(1)} kWh`).join("; ")}.`,
                    true
                  )}>Generate My Saving Tips</button>
                </div>
                {LEARN_TOPICS.map((topic) => (
                  <div key={topic.title} className="vv-glass-panel">
                    <h3>{topic.title}</h3>
                    <p className="vv-muted">{topic.summary}</p>
                    <button className="vv-chip" onClick={() => sendQuestion(topic.prompt, true)}>Ask DARM AI</button>
                  </div>
                ))}
              </section>
            )}
          </main>

          <aside className="vv-right-panel">
            <div className="vv-quick-card">
              <div className="vv-row-between">
                <h4>⚡ Quick Info</h4>
                <button className="vv-view-all" onClick={() => setTab("Load")}>View All →</button>
              </div>

              <div className="vv-gauge-wrap">
                <svg viewBox="0 0 200 120" className="vv-gauge">
                  <defs>
                    <linearGradient id="gaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#10b981" />
                      <stop offset="50%" stopColor="#facc15" />
                      <stop offset="100%" stopColor="#ef4444" />
                    </linearGradient>
                  </defs>
                  <path d="M 20 100 A 80 80 0 0 1 180 100" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="14" strokeLinecap="round" />
                  <path
                    d="M 20 100 A 80 80 0 0 1 180 100"
                    fill="none"
                    stroke="url(#gaugeGrad)"
                    strokeWidth="14"
                    strokeLinecap="round"
                    strokeDasharray="251.2"
                    strokeDashoffset={strokeDashoffset}
                  />
                </svg>
                <div className="vv-gauge-text">
                  <span className="bolt">⚡</span>
                  <strong>{totalWatts} W</strong>
                  <small>Combined Load</small>
                  <span className="amps">↑ {totalAmps.toFixed(1)} A estimated</span>
                </div>
              </div>

              <div className="vv-latest-bill">
                <div className="bill-info">
                  <span className="bill-icon">📄</span>
                  <div>
                    <small>Latest Bill</small>
                    <strong>{latestBill ? `₹${latestBill.details.amount}` : "—"}</strong>
                  </div>
                </div>
                <label className="vv-upload-btn">
                  ☁️ Upload Bill
                  <input type="file" accept=".pdf,image/png,image/jpeg,image/webp" multiple onChange={handleBillUpload} hidden />
                </label>
              </div>
            </div>
          </aside>
        </div>
      </div>

      {voiceModalOpen && (
        <div className="vv-modal-overlay" onClick={() => { window.speechSynthesis?.cancel(); recognitionRef.current?.stop(); setVoiceModalOpen(false); setVoiceState("idle"); }}>
          <div className="vv-modal" onClick={(e) => e.stopPropagation()}>
            <span className="vv-badge">{voiceState.toUpperCase()}</span>
            <div className={`vv-orb-ring ${voiceState}`}><div className="vv-orb-inner">🎙️</div></div>
            <p className="vv-transcript">{liveTranscript || messages[messages.length - 1]?.text}</p>
            <div className="vv-inline-form">
              <button className="vv-primary-btn" onClick={startVoice}>Speak</button>
              <button className="vv-chip" onClick={() => { window.speechSynthesis?.cancel(); recognitionRef.current?.stop(); setVoiceModalOpen(false); setVoiceState("idle"); }}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
