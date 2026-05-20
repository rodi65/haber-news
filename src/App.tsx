import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Play,
  Pause,
  Plus,
  Trash2,
  FileText,
  Link,
  Sparkles,
  Clock,
  Check,
  Loader2,
  Volume2,
  VolumeX,
  Volume1,
  BookOpen,
  ArrowRight,
  Shuffle,
  Volume,
  HelpCircle,
  TrendingUp,
  Radio,
  Share2,
  ListRestart
} from "lucide-react";
import { SavedArticle, PersonaType, LengthType, FocusAngleType, PlaybackState } from "./types";
import { getArticlesFromDB, saveArticleToDB, deleteArticleFromDB } from "./utils/db";
import { decodePCMToBase64, estimateSpeechDuration, generateTransitionScript } from "./utils/audio";

// Standard preset voices and descriptions in Turkish
const VOICES = [
  { id: "Zephyr", name: "Zephyr", gender: "Kadın", desc: "Yumuşak, samimi ve akıcı ses", style: "Doğal" },
  { id: "Kore", name: "Kore", gender: "Kadın", desc: "Berrak ve son derece profesyonel", style: "Resmi" },
  { id: "Fenrir", name: "Fenrir", gender: "Erkek", desc: "Derin, olgun ve otoriter anlatım", style: "Editöryal" },
  { id: "Charon", name: "Charon", gender: "Erkek", desc: "Zengin ve kusursuz radyocu spiker", style: "Haber Bülteni" },
  { id: "Puck", name: "Puck", gender: "Erkek", desc: "Sıcak, enerjik ve sohbet tarzı", style: "Podcast Tarzı" }
];

// Presets for the audio persona/tone in Turkish
const PERSONAS = [
  { id: "anchor", title: "Sabah Spikeri", icon: "🎙️", desc: "Dinamik, enerjik ve klasik radyo haberleri tarzı." },
  { id: "podcaster", title: "Sakin Podcaster", icon: "☕", desc: "Rahat, sohbet havasında ve düşünceli editöryal anlatım." },
  { id: "analyst", title: "Keskin Analist", icon: "📈", desc: "Doğrudan, net, finansal trendleri ve piyasa etkilerini vurgulayan analiz." },
  { id: "companion", title: "Huzurlu Yoldaş", icon: "🧘", desc: "Sıcak, nazik ve rahatlatıcı. Yol yorgunluğu ve yoğun trafik stresi için harika." }
];

export default function App() {
  // DB & Article States
  const [articles, setArticles] = useState<SavedArticle[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  // New Article Form States
  const [activeTab, setActiveTab] = useState<"url" | "manual">("url");
  const [urlInput, setUrlInput] = useState("");
  const [extractingUrl, setExtractingUrl] = useState(false);
  
  const [manualTitle, setManualTitle] = useState("");
  const [manualSource, setManualSource] = useState("");
  const [manualContent, setManualContent] = useState("");

  // Personalization settings State
  const [selectedVoice, setSelectedVoice] = useState("Zephyr");
  const [selectedPersona, setSelectedPersona] = useState<PersonaType>("podcaster");
  const [selectedLength, setSelectedLength] = useState<LengthType>("standard");
  const [selectedFocus, setSelectedFocus] = useState<FocusAngleType>("factual");
  const [creationStatus, setCreationStatus] = useState<string>("");
  const [isGenerating, setIsGenerating] = useState(false);

  // Playlist state (selected summaries for the commute sequence)
  const [selectedArticleIds, setSelectedArticleIds] = useState<string[]>([]);
  const [isCompilingPlaylist, setIsCompilingPlaylist] = useState(false);

  // Core Playback State (Web Audio API)
  const [playbackSpeed, setPlaybackSpeed] = useState(1.25); // commuters prefer 1.25x or 1.5x by default!
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [currentQueue, setCurrentQueue] = useState<Array<{
    type: "article" | "transition";
    id: string; // references article ID, or transition identifier
    title: string;
    text: string;
    audioBase64: string; 
    audioBuffer: AudioBuffer | null;
  }>>([]);
  const [queueIndex, setQueueIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalSegmentDuration, setTotalSegmentDuration] = useState(0);
  const [visualizerHeights, setVisualizerHeights] = useState<number[]>([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10]);

  // Audio Context Ref Structures
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const currentGainNodeRef = useRef<GainNode | null>(null);
  const startTimeRef = useRef<number>(0);         // timestamp in audioCtx when current playback offset started
  const accumTimeRef = useRef<number>(0);          // offset (in seconds) that has already been seeked or played
  const timerIntervalRef = useRef<number | null>(null);
  const visualIntervalRef = useRef<number | null>(null);

  // Load database articles on mount
  useEffect(() => {
    async function loadDB() {
      try {
        const list = await getArticlesFromDB();
        setArticles(list);
        if (list.length > 0) {
          // Select all by default for the playlist
          setSelectedArticleIds(list.map(a => a.id));
        }
      } catch (err) {
        console.error("Error loading IndexedDB data:", err);
      } finally {
        setLoadingList(false);
      }
    }
    loadDB();
  }, []);

  // Update selection lists when list changes
  const toggleSelectArticle = (id: string) => {
    if (selectedArticleIds.includes(id)) {
      setSelectedArticleIds(selectedArticleIds.filter(aid => aid !== id));
    } else {
      setSelectedArticleIds([...selectedArticleIds, id]);
    }
  };

  // Helper function to build dynamic simulation heights for the mock graphic equalizer
  useEffect(() => {
    if (isPlaying) {
      visualIntervalRef.current = window.setInterval(() => {
        setVisualizerHeights(
          Array.from({ length: 14 }, () => Math.floor(Math.random() * 40) + 5)
        );
      }, 100);
    } else {
      if (visualIntervalRef.current) clearInterval(visualIntervalRef.current);
      setVisualizerHeights(Array(14).fill(4));
    }
    return () => {
      if (visualIntervalRef.current) clearInterval(visualIntervalRef.current);
    };
  }, [isPlaying]);

  // Manage internal audio playback timers
  useEffect(() => {
    if (isPlaying) {
      timerIntervalRef.current = window.setInterval(() => {
        if (audioCtxRef.current) {
          const elapsedSinceStart = (audioCtxRef.current.currentTime - startTimeRef.current) * playbackSpeed;
          const currentTotal = accumTimeRef.current + elapsedSinceStart;
          if (currentTotal >= totalSegmentDuration) {
            handleSegmentEnd();
          } else {
            setCurrentTime(currentTotal);
          }
        }
      }, 250);
    } else {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    }
    return () => {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    };
  }, [isPlaying, playbackSpeed, totalSegmentDuration]);

  // Handle URL News extraction
  const handleExtractUrl = async () => {
    if (!urlInput || !urlInput.startsWith("http")) {
      alert("Please provide a valid URL starting with http/https.");
      return;
    }
    setExtractingUrl(true);
    setCreationStatus("Fetching site text and sanitizing structure...");
    try {
      const response = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: urlInput }),
      });
      const data = await response.json();
      if (!response.ok || data.error) {
        throw new Error(data.error || "Failed to parse page.");
      }
      setManualTitle(data.title || "");
      setManualSource(data.source || "Web News Source");
      setManualContent(data.content || "");
      setActiveTab("manual"); // Switch to editor so they can review/tweak
      setCreationStatus("Extracted successfully! Review details and click generate below.");
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Could not extract article content. You can manually copy-paste the text content instead!");
      setCreationStatus("");
    } finally {
      setExtractingUrl(false);
    }
  };

  // Generate customized news summary & synthesis TTS audio
  const handleGenerateSummary = async () => {
    if (!manualContent) {
      alert("Please extract a news link or paste news body text into the contents area.");
      return;
    }
    setIsGenerating(true);
    setCreationStatus("Analyzing article draft...");
    try {
      // Step A: Request Gemini custom summary script written as spoken broadcast text
      setCreationStatus("Writing spoken script (Gemini Flash)...");
      const summaryRes = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: manualTitle || "Untitled Article",
          source: manualSource || "Web News",
          content: manualContent,
          length: selectedLength,
          persona: selectedPersona,
          focusAngle: selectedFocus
        })
      });
      const summaryData = await summaryRes.json();
      if (!summaryRes.ok || summaryData.error) {
        throw new Error(summaryData.error || "Summarization block failed.");
      }

      const generatedScript = summaryData.summaryText;

      // Step B: Request TTS synthesis from gemini-3.1-flash-tts-preview
      setCreationStatus(`Synthesizing voice with narrator voice ${selectedVoice} (Gemini TTS)...`);
      const ttsRes = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: generatedScript,
          voiceName: selectedVoice
        })
      });
      const ttsData = await ttsRes.json();
      if (!ttsRes.ok || ttsData.error) {
        throw new Error(ttsData.error || "TTS synthesis block failed.");
      }

      setCreationStatus("Saving to database...");
      
      const newArticle: SavedArticle = {
        id: "art_" + Date.now(),
        title: manualTitle || "Quick Bullet News Story",
        source: manualSource || "Personal Desk",
        url: urlInput || "",
        content: manualContent,
        summary: generatedScript,
        voice: selectedVoice,
        persona: selectedPersona,
        length: selectedLength,
        focusAngle: selectedFocus,
        audioBase64: ttsData.audioBase64,
        addedAt: new Date().toISOString(),
        estimatedDuration: estimateSpeechDuration(generatedScript)
      };

      await saveArticleToDB(newArticle);
      
      // Update local state list
      const updatedList = await getArticlesFromDB();
      setArticles(updatedList);
      
      // Select it in default playlist queue automatically
      setSelectedArticleIds(prev => [newArticle.id, ...prev]);

      // Reset Form State
      setManualTitle("");
      setManualSource("");
      setManualContent("");
      setUrlInput("");
      setCreationStatus("Created summary successfully! Saved to playlist below.");
      
      // Play the newly generated summary immediately
      playSingleArticleImmediate(newArticle);

    } catch (err: any) {
      console.error(err);
      alert(`Error during processing: ${err.message}`);
      setCreationStatus(`Failed: ${err.message}`);
    } finally {
      setIsGenerating(false);
    }
  };

  // Delete an article from the view list
  const handleDeleteArticle = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm("Remove this summary from your device?")) return;
    try {
      // If currently playing, stop audio
      if (isPlaying && queueIndex >= 0 && currentQueue[queueIndex]?.id === id) {
        stopAudioEngine();
      }
      await deleteArticleFromDB(id);
      setArticles(articles.filter(a => a.id !== id));
      setSelectedArticleIds(selectedArticleIds.filter(aid => aid !== id));
    } catch (err) {
      console.error(err);
    }
  };

  // Build the Audio Queue for a single direct article request
  const playSingleArticleImmediate = async (article: SavedArticle) => {
    try {
      // Clean up previous playing audio
      stopAudioEngine();
      setCreationStatus(`Loading audio: ${article.title}`);

      if (!article.audioBase64) {
        alert("This article does not have pre-synthesized audio.");
        return;
      }

      const decodedBuffer = await decodePCMToBase64(article.audioBase64);
      
      const singleItemQueue = [{
        type: "article" as const,
        id: article.id,
        title: article.title,
        text: article.summary,
        audioBase64: article.audioBase64,
        audioBuffer: decodedBuffer
      }];

      setCurrentQueue(singleItemQueue);
      setQueueIndex(0);
      playBufferSegment(decodedBuffer, singleItemQueue[0].title);
    } catch (e: any) {
      console.error(e);
      alert(`Failed to decode audio play buffer: ${e.message}`);
    }
  };

  // Stitches selected playlist queue with radio announcer transitions dynamically
  const compileAndPlayCommutePlaylist = async () => {
    const activeArticles = articles.filter(a => selectedArticleIds.includes(a.id));
    if (activeArticles.length === 0) {
      alert("Please select at least one article summary in the queue first!");
      return;
    }

    setIsCompilingPlaylist(true);
    setCreationStatus("Creating personalized commute announcer segments...");
    stopAudioEngine();

    try {
      const temporaryCompiledQueue: typeof currentQueue = [];
      
      // A. Intro Announcement Segment
      _updateStatus("Announcing Radio Broadcast Intro segment...");
      const introScript = generateTransitionScript("intro", {
        titles: activeArticles.map(a => a.title),
        personaName: selectedPersona
      });
      const introAudio64 = await synthesizeTTSTransit(introScript, selectedVoice);
      const introBuffer = await decodePCMToBase64(introAudio64);

      temporaryCompiledQueue.push({
        type: "transition",
        id: "intro_segment",
        title: "Announcer (Commute Opening)",
        text: introScript,
        audioBase64: introAudio64,
        audioBuffer: introBuffer
      });

      // B. Individual article queues with transitions between them
      for (let i = 0; i < activeArticles.length; i++) {
        const article = activeArticles[i];
        
        // Let's decode this article's summary buffer
        _updateStatus(`Decoding story summary: ${article.title}...`);
        const artBuffer = article.audioBase64 
          ? await decodePCMToBase64(article.audioBase64)
          : null;

        temporaryCompiledQueue.push({
          type: "article",
          id: article.id,
          title: article.title,
          text: article.summary,
          audioBase64: article.audioBase64 || "",
          audioBuffer: artBuffer
        });

        // Add middle interlude segment if there are stories remaining
        if (i < activeArticles.length - 1) {
          const nextArticle = activeArticles[i + 1];
          _updateStatus(`Pre-building transition path to next story...`);
          const interludeScript = generateTransitionScript("interlude", {
            currentTitle: article.title,
            nextTitle: nextArticle.title,
            nextSource: nextArticle.source,
            personaName: selectedPersona
          });
          const interludeAudio64 = await synthesizeTTSTransit(interludeScript, selectedVoice);
          const interludeBuffer = await decodePCMToBase64(interludeAudio64);

          temporaryCompiledQueue.push({
            type: "transition",
            id: `transition_${i}`,
            title: `Announcer (Transition)`,
            text: interludeScript,
            audioBase64: interludeAudio64,
            audioBuffer: interludeBuffer
          });
        }
      }

      // C. Outro Announcement Segment
      _updateStatus("Synthesizing broadcast Outro segment...");
      const outroScript = generateTransitionScript("outro", {
        personaName: selectedPersona
      });
      const outroAudio64 = await synthesizeTTSTransit(outroScript, selectedVoice);
      const outroBuffer = await decodePCMToBase64(outroAudio64);

      temporaryCompiledQueue.push({
        type: "transition",
        id: "outro_segment",
        title: "Announcer (Closing)",
        text: outroScript,
        audioBase64: outroAudio64,
        audioBuffer: outroBuffer
      });

      // Set state and launch the commute sequence!
      setCurrentQueue(temporaryCompiledQueue);
      setQueueIndex(0);
      setCreationStatus("Playlist ready! Announcer taking off...");
      
      const firstSegment = temporaryCompiledQueue[0];
      if (firstSegment.audioBuffer) {
        playBufferSegment(firstSegment.audioBuffer, firstSegment.title);
      }
    } catch (err: any) {
      console.error(err);
      alert(`Failed to compile show program. Check API: ${err.message}`);
    } finally {
      setIsCompilingPlaylist(false);
    }

    function _updateStatus(msg: string) {
      setCreationStatus(msg);
    }
  };

  // Call server TTS helper as part of transitional segment creation
  const synthesizeTTSTransit = async (text: string, voiceName: string): Promise<string> => {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voiceName })
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      throw new Error(data.error || "Speech segment fetch broke.");
    }
    return data.audioBase64;
  };

  // CORE PLAYBACK CONTROLLER: Play individual speech segment buffer
  const playBufferSegment = (buffer: AudioBuffer, label: string, startOffset: number = 0) => {
    try {
      // Allocate Web Audio Context standard elements
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtxClass();
      } else if (audioCtxRef.current.state === "suspended") {
        audioCtxRef.current.resume();
      }

      const ctx = audioCtxRef.current;
      const srcNode = ctx.createBufferSource();
      const gainNode = ctx.createGain();

      srcNode.buffer = buffer;
      srcNode.playbackRate.value = playbackSpeed; // Apply chosen commute speed!
      
      // Connect sound route: Source -> Gain -> Destination
      srcNode.connect(gainNode);
      gainNode.connect(ctx.destination);

      // Volume settings
      const finalVolume = isMuted ? 0 : volume;
      gainNode.gain.setValueAtTime(finalVolume, ctx.currentTime);

      // Record offsets
      startTimeRef.current = ctx.currentTime;
      accumTimeRef.current = startOffset;
      setTotalSegmentDuration(buffer.duration);
      setCurrentTime(startOffset);

      // Run
      srcNode.start(0, startOffset / playbackSpeed); // Seek start position takes speed parameter calibration
      
      activeSourceNodeRef.current = srcNode;
      currentGainNodeRef.current = gainNode;
      setIsPlaying(true);
    } catch (err) {
      console.error("Audio Web Source play sequence failed:", err);
    }
  };

  const handleSegmentEnd = () => {
    // Current segment is complete! Let's check if there is an item in the queue
    const nextIdx = queueIndex + 1;
    if (nextIdx < currentQueue.length) {
      setQueueIndex(nextIdx);
      const nextSegment = currentQueue[nextIdx];
      if (nextSegment.audioBuffer) {
        setCurrentTime(0);
        playBufferSegment(nextSegment.audioBuffer, nextSegment.title);
      } else {
        // Fallback: Skip if missing
        handleSegmentEnd();
      }
    } else {
      // Completed last element in queue!
      stopAudioEngine();
      setCurrentTime(0);
      setQueueIndex(-1);
      setCreationStatus("Playlist complete! Drive safely!");
    }
  };

  const stopAudioEngine = () => {
    try {
      if (activeSourceNodeRef.current) {
        activeSourceNodeRef.current.stop();
        activeSourceNodeRef.current.disconnect();
        activeSourceNodeRef.current = null;
      }
    } catch (e) {
      // Already stopped
    }
    setIsPlaying(false);
  };

  const handlePlayPause = () => {
    if (isPlaying) {
      // Pause engine
      try {
        if (activeSourceNodeRef.current) {
          activeSourceNodeRef.current.stop();
          activeSourceNodeRef.current.disconnect();
          activeSourceNodeRef.current = null;
        }
        // Save current progress in state so we can resume from here later
        if (audioCtxRef.current) {
          const elapsed = (audioCtxRef.current.currentTime - startTimeRef.current) * playbackSpeed;
          accumTimeRef.current += elapsed;
        }
        setIsPlaying(false);
      } catch (err) {
        console.error(err);
      }
    } else {
      // Resume engine
      if (queueIndex >= 0 && currentQueue[queueIndex]) {
        const seg = currentQueue[queueIndex];
        if (seg.audioBuffer) {
          playBufferSegment(seg.audioBuffer, seg.title, accumTimeRef.current);
        }
      } else if (articles.length > 0) {
        // Play first article of the playlist by default
        const firstSelected = articles.find(a => selectedArticleIds.includes(a.id)) || articles[0];
        playSingleArticleImmediate(firstSelected);
      } else {
        alert("Please extract an article summary to start playing news audio!");
      }
    }
  };

  // Seek forward / backward in increments
  const handleSeekOffset = (seconds: number) => {
    if (queueIndex < 0 || !currentQueue[queueIndex] || !currentQueue[queueIndex].audioBuffer) return;
    
    // Calculate current location
    let currentPos = currentTime;
    if (isPlaying && audioCtxRef.current) {
      currentPos = accumTimeRef.current + (audioCtxRef.current.currentTime - startTimeRef.current) * playbackSpeed;
    }

    let newPos = currentPos + seconds;
    if (newPos < 0) newPos = 0;
    if (newPos > totalSegmentDuration) {
      // Skip to next segment
      handleSegmentEnd();
      return;
    }

    // Reboot node play position
    stopAudioEngine();
    playBufferSegment(currentQueue[queueIndex].audioBuffer!, currentQueue[queueIndex].title, newPos);
  };

  // Adjust volume settings
  const handleVolumeChange = (v: number) => {
    setVolume(v);
    setIsMuted(false);
    if (currentGainNodeRef.current && audioCtxRef.current) {
      currentGainNodeRef.current.gain.setValueAtTime(v, audioCtxRef.current.currentTime);
    }
  };

  const handleMuteToggle = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (currentGainNodeRef.current && audioCtxRef.current) {
      const targetVol = nextMuted ? 0 : volume;
      currentGainNodeRef.current.gain.setValueAtTime(targetVol, audioCtxRef.current.currentTime);
    }
  };

  // Speed adjusts on real-time active playing node!
  const changeSpeedFactor = (speed: number) => {
    setPlaybackSpeed(speed);
    if (activeSourceNodeRef.current && audioCtxRef.current) {
      activeSourceNodeRef.current.playbackRate.setValueAtTime(speed, audioCtxRef.current.currentTime);
    }
  };

  // Format second outputs, e.g. 132 -> "2:12"
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  const activeSegmentText = queueIndex >= 0 && currentQueue[queueIndex]
    ? currentQueue[queueIndex].text
    : "Your playlist queue is clean. Customize or add news articles on the left column, then hit synthesize to load spoken broadcasts.";

  const activeSegmentTitle = queueIndex >= 0 && currentQueue[queueIndex]
    ? currentQueue[queueIndex].title
    : "No Audio Selected";

  const totalCommuteDurationEstimate = selectedArticleIds.reduce((sum, id) => {
    const art = articles.find(a => a.id === id);
    return sum + (art?.estimatedDuration || 90);
  }, 0) + (selectedArticleIds.length * 15); // Add transition margins

  return (
    <div className="min-h-screen bg-[#050505] text-[#f5f2ed] font-sans tracking-tight antialiased" id="app_root">
      
      {/* 1. Header Layout block */}
      <header className="border-b border-white/10 py-6 bg-[#050505]" id="news_header">
        <div className="max-w-7xl mx-auto px-4 md:px-8 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {/* Elegant retro mechanical voice visualizer logo */}
            <div className="w-10 h-10 bg-white flex items-center justify-center rounded-sm">
              <div className="w-1 h-6 bg-black mx-0.5 animate-pulse"></div>
              <div className="w-1 h-4 bg-black mx-0.5"></div>
              <div className="w-1 h-7 bg-black mx-0.5"></div>
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tighter text-white font-serif" id="app_title">
                VOX COMMUTE
              </h1>
              <p className="text-[10px] text-[#d4af37] font-bold tracking-[0.25em] uppercase">
                YAPAY ZEKA HABER RADYOSU
              </p>
            </div>
          </div>

          {/* Luxury navigation menu layer */}
          <nav className="hidden md:flex gap-8 text-[11px] font-bold uppercase tracking-[0.2em] text-white/50">
            <span className="text-white border-b border-[#d4af37] pb-1">Günlük Özet</span>
            <span className="hover:text-white transition-colors cursor-pointer">Kütüphane</span>
            <span className="hover:text-white transition-colors cursor-pointer">Arşiv</span>
            <span className="hover:text-white transition-colors cursor-pointer">Ses Ayarları</span>
          </nav>
          
          <div className="flex items-center gap-4 text-xs font-mono text-white/50 bg-white/5 border border-white/10 px-4 py-2 rounded-md">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#d4af37] animate-pulse"></span>
            <span className="tracking-widest uppercase text-[10px] text-white/70">24kHz Sentezleme Aktif</span>
            <span className="hidden sm:inline border-l border-white/10 pl-4 text-white/40">20 Mayıs 2026</span>
          </div>
        </div>
      </header>

      {/* 2. Main content container */}
      <main className="max-w-7xl mx-auto px-4 md:px-8 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        
        {/* Left Column Section: Article Parser Gate (5 span) */}
        <section className="lg:col-span-12 xl:col-span-5 space-y-6" id="setup_and_parser_gate">
          
          <div className="bg-[#080808] border border-white/10 rounded-xl p-6" id="input_card">
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-white/10">
              <h3 className="font-serif text-lg font-medium text-white flex items-center gap-2 italic">
                <BookOpen className="w-4 h-4 text-[#d4af37]" />
                Haber Giriş Paneli
              </h3>
              <span className="text-[10px] font-bold tracking-widest text-[#d4af37] uppercase bg-[#d4af37]/10 px-2 py-0.5 rounded-sm">ADIM 1</span>
            </div>

            {/* Selector Tab for inputs */}
            <div className="grid grid-cols-2 gap-2 mb-4 p-1 bg-white/5 border border-white/5 rounded-lg">
              <button
                id="tab_link_extract"
                onClick={() => setActiveTab("url")}
                className={`py-2 text-[11px] font-bold uppercase tracking-wider rounded-md transition-all flex items-center justify-center gap-2 ${
                  activeTab === "url"
                    ? "bg-[#d4af37] text-black shadow-sm"
                    : "text-white/60 hover:text-white"
                }`}
              >
                <Link className="w-3.5 h-3.5" />
                Haber Linki Yapıştır
              </button>
              <button
                id="tab_manual_input"
                onClick={() => setActiveTab("manual")}
                className={`py-2 text-[11px] font-bold uppercase tracking-wider rounded-md transition-all flex items-center justify-center gap-2 ${
                  activeTab === "manual"
                    ? "bg-[#d4af37] text-black shadow-sm"
                    : "text-white/60 hover:text-white"
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                Haber Metni Yapıştır
              </button>
            </div>

            {/* TAB A: Instant Web URL Extractor using Gemini */}
            {activeTab === "url" && (
              <div className="space-y-4" id="url_extraction_form">
                <div>
                  <label className="block text-[10px] font-bold text-white/50 uppercase tracking-[0.2em] mb-1.5">
                    Haber Makalesi URL Bağlantısı
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      placeholder="Örn. https://news.bbc.co.uk/article-102"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      className="bg-white/[0.03] border border-white/10 text-sm rounded-lg block w-full p-2.5 focus:ring-1 focus:ring-[#d4af37] focus:border-[#d4af37] outline-none text-white placeholder-white/30"
                    />
                    <button
                      type="button"
                      id="btn_extract_url"
                      onClick={handleExtractUrl}
                      disabled={extractingUrl}
                      className="bg-white text-black font-semibold text-xs px-5 py-2.5 rounded-lg hover:bg-[#d4af37] hover:text-black transition-colors inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      {extractingUrl ? (
                        <Loader2 className="w-4 h-4 animate-spin text-black" />
                      ) : (
                        "Çözümle"
                      )}
                    </button>
                  </div>
                  <p className="text-xs text-white/40 mt-2 italic leading-relaxed">
                    Sunucumuz bağlantıdaki metni anında çekerek bülten pencerelerini, reklamları ve gereksiz menüleri temizler ve haberi optimize eder.
                  </p>
                </div>
              </div>
            )}

            {/* TAB B: Direct Text inputs */}
            {activeTab === "manual" && (
              <div className="space-y-4" id="manual_paste_form">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-white/50 uppercase tracking-[0.2em] mb-1.5">
                      Haber Başlığı
                    </label>
                    <input
                      type="text"
                      placeholder="Başlık girin..."
                      value={manualTitle}
                      onChange={(e) => setManualTitle(e.target.value)}
                      className="bg-white/[0.03] border border-white/10 text-sm rounded-lg block w-full p-2.5 focus:ring-1 focus:ring-[#d4af37] focus:border-[#d4af37] outline-none text-white placeholder-white/30"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-white/50 uppercase tracking-[0.2em] mb-1.5">
                      Yayıncı / Kaynak
                    </label>
                    <input
                      type="text"
                      placeholder="Örn. Wired, BBC, Reuters"
                      value={manualSource}
                      onChange={(e) => setManualSource(e.target.value)}
                      className="bg-white/[0.03] border border-white/10 text-sm rounded-lg block w-full p-2.5 focus:ring-1 focus:ring-[#d4af37] focus:border-[#d4af37] outline-none text-white placeholder-white/30"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-white/50 uppercase tracking-[0.2em] mb-1.5">
                    Haber Ana Metni
                  </label>
                  <textarea
                    rows={5}
                    placeholder="Haber içeriğini ya da kendi notlarınonızı buraya yapıştırın..."
                    value={manualContent}
                    onChange={(e) => setManualContent(e.target.value)}
                    className="bg-white/[0.03] border border-white/10 text-sm rounded-lg block w-full p-2.5 focus:ring-1 focus:ring-[#d4af37] focus:border-[#d4af37] outline-none text-white placeholder-white/30 font-sans"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Speaker, Length, Persona choices */}
          <div className="bg-[#080808] border border-white/10 rounded-xl p-6 space-y-5" id="personalization_desk">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-serif text-lg font-medium text-white flex items-center gap-2 italic">
                <Sparkles className="w-4 h-4 text-[#d4af37]" />
                Karakteristik Özelleştirme
              </h3>
              <span className="text-[10px] font-bold tracking-widest text-[#d4af37] uppercase bg-[#d4af37]/10 px-2 py-0.5 rounded-sm">ADIM 2</span>
            </div>

            {/* Narrator voices panel */}
            <div>
              <h4 className="text-[10px] font-bold text-white/50 uppercase tracking-[0.2em] mb-3">
                Spiker Ses Seçeneği ve Aksan
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" id="voice_list">
                {VOICES.map((v) => (
                  <button
                    key={v.id}
                    id={`voice_select_${v.id}`}
                    onClick={() => setSelectedVoice(v.id)}
                    className={`p-3 rounded-lg border text-left transition-all ${
                      selectedVoice === v.id
                        ? "border-[#d4af37] bg-[#d4af37]/10 shadow-md"
                        : "border-white/5 hover:border-white/20 bg-white/[0.01]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-white/90">{v.name}</span>
                      <span className="text-[9px] font-mono text-[#d4af37] bg-[#d4af37]/10 px-1.5 py-0.5 rounded uppercase">
                        {v.style}
                      </span>
                    </div>
                    <p className="text-[10px] text-white/40 mt-1 leading-tight">{v.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Tone Persona Selector */}
            <div>
              <h4 className="text-[10px] font-bold text-white/50 uppercase tracking-[0.2em] mb-3">
                Yayın Akışı Modu / Tarzı
              </h4>
              <div className="grid grid-cols-2 gap-2.5" id="persona_grid">
                {PERSONAS.map((p) => (
                  <button
                    key={p.id}
                    id={`persona_select_${p.id}`}
                    onClick={() => setSelectedPersona(p.id as any)}
                    className={`p-3 rounded-lg border text-left transition-all ${
                      selectedPersona === p.id
                        ? "border-[#d4af37] bg-[#d4af37]/10"
                        : "border-white/5 hover:border-white/20 bg-white/[0.01]"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm">{p.icon}</span>
                      <span className="font-bold text-xs text-white/95">{p.title}</span>
                    </div>
                    <p className="text-[9px] text-white/40 mt-1.5 leading-snug">{p.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Length control & analytical angles */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[10px] font-bold text-white/50 uppercase tracking-[0.2em] mb-2">
                  Bülten Süresi
                </label>
                <select
                  id="select_summary_length"
                  value={selectedLength}
                  onChange={(e) => setSelectedLength(e.target.value as any)}
                  className="bg-white/[0.03] border border-white/10 text-xs rounded-lg block w-full p-2.5 focus:ring-1 focus:ring-[#d4af37] focus:border-[#d4af37] outline-none text-white font-medium"
                >
                  <option value="quick" className="bg-[#080808]">Hızlı Notlar (45sn)</option>
                  <option value="standard" className="bg-[#080808]">Standart Rapor (1.5dk)</option>
                  <option value="detailed" className="bg-[#080808]">Detaylı Analiz (3dk)</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-white/50 uppercase tracking-[0.2em] mb-2">
                  Odak Noktası
                </label>
                <select
                  id="select_focus_angle"
                  value={selectedFocus}
                  onChange={(e) => setSelectedFocus(e.target.value as any)}
                  className="bg-white/[0.03] border border-white/10 text-xs rounded-lg block w-full p-2.5 focus:ring-1 focus:ring-[#d4af37] focus:border-[#d4af37] outline-none text-white font-medium"
                >
                  <option value="factual" className="bg-[#080808]">Ana Bilgiler</option>
                  <option value="implications" className="bg-[#080808]">Gelecek/Finans Etkileri</option>
                  <option value="layman" className="bg-[#080808]">Yalın-Basit Anlatım</option>
                </select>
              </div>
            </div>

            {/* Generating trigger actions */}
            <button
              onClick={handleGenerateSummary}
              disabled={isGenerating || extractingUrl}
              id="btn_generate_audio_summary"
              className="w-full bg-white hover:bg-[#d4af37] text-black font-semibold text-xs uppercase tracking-widest py-3.5 rounded-lg transition-all inline-flex justify-center items-center gap-2 disabled:opacity-50"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-black" />
                  Yayın Metni ve Sesi Sentezleniyor...
                </>
              ) : (
                <>
                  <Radio className="w-4 h-4" />
                  Sesli Bülteni Sentezle
                </>
              )}
            </button>

            {/* Live operational log messages */}
            {creationStatus && (
              <div className="p-3 bg-white/5 border border-dashed border-[#d4af37]/30 rounded-lg text-[11px] font-mono text-white/70 flex items-start gap-2">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#d4af37] animate-ping mt-1"></span>
                <span className="leading-snug">{creationStatus}</span>
              </div>
            )}
          </div>

          {/* Nasıl Kullanılır? Guide Deck */}
          <div className="bg-[#080808]/80 border border-white/10 rounded-xl p-6 space-y-4" id="how_to_use_card">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <h3 className="font-serif text-lg font-medium text-white flex items-center gap-2 italic">
                <HelpCircle className="w-4 h-4 text-[#d4af37]" />
                Nasıl Kullanılır?
              </h3>
              <span className="text-[9px] font-mono text-white/50 bg-white/10 px-2 py-0.5 rounded-sm uppercase tracking-widest">Kılavuz</span>
            </div>

            <div className="space-y-4 text-xs leading-relaxed text-white/80">
              {/* Step 1 */}
              <div className="flex gap-3">
                <span className="text-[#d4af37] font-mono font-bold text-sm">01.</span>
                <div>
                  <h4 className="font-bold text-white mb-0.5">Haberleri Giriş Paneline Ekleyin</h4>
                  <p className="text-white/60 text-[11px]">
                    Beğendiğiniz bir haber linkini (URL) yapıştırıp <strong>'Çözümle'</strong> diyerek metni otomatik olarak ayıklayın veya kendi haberinizi/notlarınızı doğrudan metin alanına yazın.
                  </p>
                </div>
              </div>

              {/* Step 2 */}
              <div className="flex gap-3">
                <span className="text-[#d4af37] font-mono font-bold text-sm">02.</span>
                <div>
                  <h4 className="font-bold text-white mb-0.5">Spiker ve Tarz Seçimi Yapın</h4>
                  <p className="text-white/60 text-[11px]">
                    Yapay zekanın haberlerinizi seslendireceği spiker sesini, konuşma tarzını, rapor uzunluğunu ve odağını dilediğiniz gibi ayarlayın.
                  </p>
                </div>
              </div>

              {/* Step 3 */}
              <div className="flex gap-3">
                <span className="text-[#d4af37] font-mono font-bold text-sm">03.</span>
                <div>
                  <h4 className="font-bold text-white mb-0.5">Haber Ses Dosyasını Sentezleyin</h4>
                  <p className="text-white/60 text-[11px]">
                    <strong>'Sesli Bülteni Sentezle'</strong> butonuna tıklayarak yayınınızın özel radyo metnini ve yüksek kaliteli ses dosyasını oluşturun. Hazırlanan haber listenizde belirecektir.
                  </p>
                </div>
              </div>

              {/* Step 4 */}
              <div className="flex gap-3">
                <span className="text-[#d4af37] font-mono font-bold text-sm">04.</span>
                <div>
                  <h4 className="font-bold text-white mb-0.5">Yolculuk Radyosunu Başlatın</h4>
                  <p className="text-white/60 text-[11px]">
                    Grup listesinden dinlemek istediğiniz haberleri işaretleyin ve en alttaki <strong>'Tüm Seçilenleri Sırala ve Radyoyu Başlat'</strong> butonuna basın. Yapay zeka, aralara hoş spiker geçiş konuşmaları (anonslar) yerleştirerek size kesintisiz, akıcı bir radyo yayını sunacaktır!
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Column Section: Audio Console Core & Playlists (7 span) */}
        <section className="lg:col-span-12 xl:col-span-7 space-y-6" id="audio_console_core">
          
          {/* Main Cassette style Physical Player console */}
          <div className="bg-[#080808] text-white border border-white/10 rounded-2xl p-6 relative overflow-hidden flex flex-col justify-between" id="player_panel">
            
            {/* Dark wood decorative line borders */}
            <div className="absolute top-0 inset-x-0 h-1 bg-[#d4af37]"></div>

            {/* Title segment */}
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <span className="px-2 py-1 bg-white/5 text-[#d4af37] rounded-sm text-[10px] font-mono border border-white/10 animate-pulse tracking-widest font-bold">
                  📻 CANLI YAYIN
                </span>
                <p className="text-[11px] text-white/40 font-mono uppercase tracking-widest">
                  {queueIndex >= 0 ? `Bant Segmenti ${queueIndex + 1} / ${currentQueue.length}` : "Yüklü kaset yok"}
                </p>
              </div>

              {/* Speaker indicators */}
              <div className="flex items-center gap-1">
                {currentQueue.length > 0 && currentQueue[queueIndex]?.type === "transition" ? (
                  <span className="text-[10px] font-mono uppercase bg-[#d4af37]/10 text-[#d4af37] px-2 py-0.5 rounded border border-[#d4af37]/30 tracking-widest font-bold">
                    Spiker Geçiş Konuşması
                  </span>
                ) : queueIndex >= 0 ? (
                  <span className="text-[10px] font-mono uppercase bg-white/5 text-white/80 px-2 py-0.5 rounded border border-white/10 tracking-widest font-bold">
                    Aktif Haber Seslendirici
                  </span>
                ) : null}
              </div>
            </div>

            {/* PHYSICAL AUDIO CASSETTE VISUAL INTERFACE */}
            <div className="bg-[#050505] border border-white/10 rounded-xl p-6 my-3 text-center flex flex-col items-center justify-center relative" id="analog_tape">
              
              {/* Spinning tape reels */}
              <div className="flex items-center justify-center gap-12 my-3">
                
                {/* Reel A */}
                <div className="relative">
                  <motion.div
                    animate={{ rotate: isPlaying ? 360 : 0 }}
                    transition={{ repeat: Infinity, ease: "linear", duration: 4 / playbackSpeed }}
                    className="w-16 h-16 bg-[#111] rounded-full border-4 border-white/10 flex items-center justify-center relative shadow-inner"
                  >
                    {/* Spokes */}
                    <div className="w-1 h-full bg-white/20 absolute"></div>
                    <div className="h-1 w-full bg-white/20 absolute"></div>
                    <div className="w-7 h-7 bg-[#050505] rounded-full border border-white/10 z-10 flex items-center justify-center">
                      <div className="w-1.5 h-1.5 bg-[#d4af37] rounded-full"></div>
                    </div>
                  </motion.div>
                  <span className="text-[9px] font-mono text-white/30 tracking-widest block mt-1.5 font-bold">SOL KANAL</span>
                </div>

                {/* Cassette Center label display window */}
                <div className="bg-white/5 border border-white/10 rounded-lg px-4 py-2.5 font-sans min-w-[150px] text-center max-w-[180px]">
                  <p className="text-[9px] font-mono tracking-[0.25em] uppercase text-[#d4af37] font-bold">
                    {queueIndex >= 0 && currentQueue[queueIndex]?.type === "transition" ? "ANONS GEÇİŞİ" : "YOLCULUK HABERLERİ"}
                  </p>
                  <p className="text-sm font-serif font-bold text-white/90 truncate mt-1">
                    {activeSegmentTitle}
                  </p>
                  <span className="text-[9px] text-[#d4af37] bg-[#d4af37]/10 px-1.5 py-0.5 rounded-sm font-mono uppercase font-bold inline-block mt-1">
                    {playbackSpeed}x Oynatma Hızı
                  </span>
                </div>

                {/* Reel B */}
                <div className="relative">
                  <motion.div
                    animate={{ rotate: isPlaying ? 360 : 0 }}
                    transition={{ repeat: Infinity, ease: "linear", duration: 4 / playbackSpeed }}
                    className="w-16 h-16 bg-[#111] rounded-full border-4 border-white/10 flex items-center justify-center relative shadow-inner"
                  >
                    {/* Spokes */}
                    <div className="w-1 h-full bg-white/20 absolute"></div>
                    <div className="h-1 w-full bg-white/20 absolute"></div>
                    <div className="w-7 h-7 bg-[#050505] rounded-full border border-white/10 z-10 flex items-center justify-center">
                      <div className="w-1.5 h-1.5 bg-[#d4af37] rounded-full"></div>
                    </div>
                  </motion.div>
                  <span className="text-[9px] font-mono text-white/30 tracking-widest block mt-1.5 font-bold">SAĞ KANAL</span>
                </div>
              </div>

              {/* Graphic equalizing nodes block */}
              <div className="w-full h-8 flex items-end justify-center gap-1 px-4 mt-3" id="equalizer_bars">
                {visualizerHeights.map((h, index) => (
                  <div
                    key={index}
                    style={{ height: `${h}px` }}
                    className={`w-2.5 rounded-t-xs transition-all duration-100 ${
                      isPlaying 
                        ? index % 3 === 0 
                          ? "bg-[#d4af37]" 
                          : index % 3 === 1 
                            ? "bg-white/80" 
                            : "bg-[#d4af37]/40" 
                        : "bg-white/10"
                    }`}
                  ></div>
                ))}
              </div>
            </div>

            {/* TIMELINE PROGRESS & TIMES */}
            <div className="space-y-1.5 my-3">
              <div className="flex items-center justify-between text-xs font-mono text-white/40">
                <span>{formatTime(currentTime)}</span>
                <span className="text-[#d4af37] tracking-wider font-bold uppercase text-[10px]">
                  {isPlaying ? "📻 Canlı Ses Akışı Aktif" : "⏸️ Ses Yayını Duraklatıldı"}
                </span>
                <span>{formatTime(totalSegmentDuration)}</span>
              </div>
              
              {/* Custom styled range seekbar */}
              <div className="relative w-full h-1 bg-white/10 rounded-full overflow-hidden">
                <div 
                  className="h-full bg-[#d4af37] rounded-full"
                  style={{ width: `${totalSegmentDuration > 0 ? (currentTime / totalSegmentDuration) * 100 : 0}%` }}
                ></div>
                <input
                  type="range"
                  min="0"
                  max={totalSegmentDuration || 1}
                  value={currentTime}
                  onChange={(e) => {
                    const pos = parseFloat(e.target.value);
                    setCurrentTime(pos);
                    // Seek buffer play context helper
                    if (queueIndex >= 0 && currentQueue[queueIndex]?.audioBuffer) {
                      stopAudioEngine();
                      playBufferSegment(currentQueue[queueIndex].audioBuffer!, currentQueue[queueIndex].title, pos);
                    }
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
              </div>
            </div>

            {/* AUDIO MASTER CONTROLS ROW */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-1 border-t border-white/10 pt-4">
              
              {/* Speed calibration commuter shortcuts */}
              <div className="flex items-center gap-1.5" id="commute_speed_selectors">
                <span className="text-[10px] font-mono text-white/40 uppercase tracking-widest mr-1">Hız</span>
                {[1.0, 1.25, 1.5, 1.75, 2.0].map((s) => (
                  <button
                    key={s}
                    onClick={() => changeSpeedFactor(s)}
                    className={`px-2 py-1 text-[10px] font-mono font-bold rounded-sm transition-all ${
                      playbackSpeed === s
                        ? "bg-[#d4af37] text-black shadow-sm font-bold"
                        : "bg-white/5 text-white/60 hover:text-white"
                    }`}
                  >
                    {s}x
                  </button>
                ))}
              </div>

              {/* Central Player Keys */}
              <div className="flex items-center gap-4">
                {/* 10s Rewind Key */}
                <button
                  onClick={() => handleSeekOffset(-10)}
                  className="p-2 bg-white/5 hover:bg-white/10 rounded-full border border-white/10 text-white/80 transition-colors text-xs font-mono"
                  title="10 saniye geri al"
                >
                  ⏮️ 10sn
                </button>

                {/* Central Play Key */}
                <button
                  onClick={handlePlayPause}
                  className="p-4 bg-white hover:bg-[#d4af37] text-black rounded-full shadow-lg transform active:scale-95 transition-all text-lg font-bold"
                  title={isPlaying ? "Durdur" : "Başlat"}
                >
                  {isPlaying ? <Pause className="w-5 h-5 fill-current text-black" /> : <Play className="w-5 h-5 fill-current text-black" />}
                </button>

                {/* 10s Skip Key */}
                <button
                  onClick={() => handleSeekOffset(10)}
                  className="p-2 bg-white/5 hover:bg-white/10 rounded-full border border-white/10 text-white/80 transition-colors text-xs font-mono"
                  title="10 saniye ileri al"
                >
                  10sn ⏭️
                </button>
              </div>

              {/* Volume sliders */}
              <div className="flex items-center gap-2">
                <button
                  onClick={handleMuteToggle}
                  className="text-white/60 hover:text-white transition-colors"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4 text-red-400" />
                  ) : volume < 0.4 ? (
                    <Volume1 className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-[#d4af37]" />
                  )}
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={volume}
                  onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                  className="w-20 bg-white/10 accent-[#d4af37] h-1 rounded-full cursor-pointer"
                />
              </div>
            </div>

            {/* LIVE SCRIPT VERBATIM VIEW PANEL */}
            <div className="mt-5 p-4 bg-[#050505] border border-white/10 rounded-lg text-xs leading-relaxed text-white/80 max-h-[160px] overflow-y-auto font-sans">
              <span className="block font-mono text-[9px] uppercase tracking-widest text-[#d4af37] mb-1.5 font-bold">
                SUFLE VE CANLI AKIŞ METNİ
              </span>
              <p className="font-serif italic text-white/80 text-[13px] leading-relaxed">
                "{activeSegmentText}"
              </p>
            </div>
          </div>

          {/* PLAYLIST QUEUE DESK & COMPILE STATION */}
          <div className="bg-[#080808] border border-white/10 rounded-xl p-6" id="commute_queue_card">
            
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 pb-4 border-b border-white/10">
              <div>
                <h2 className="font-serif text-xl font-medium text-white italic">
                  Sentezlenen Haberleriniz
                </h2>
                <p className="text-xs text-white/40 mt-1">
                  Yayın akışınızda sıralı olarak dinlemek istediğiniz bülten segmentlerini seçin.
                </p>
              </div>
              
              {/* Duration count calculations */}
              {selectedArticleIds.length > 0 && (
                <div className="bg-white/5 border border-white/10 px-4 py-2 rounded-lg text-right">
                  <p className="text-[9px] font-mono uppercase tracking-[0.2em] text-[#d4af37] font-bold">
                    TOPLAM ÇALMA SÜRESİ
                  </p>
                  <p className="text-sm font-bold text-white mt-0.5">
                    {formatTime(totalCommuteDurationEstimate)} bülten akışı
                  </p>
                </div>
              )}
            </div>

            {/* Empty status check */}
            {articles.length === 0 && !loadingList ? (
              <div className="text-center py-10 px-4 border border-dashed border-white/10 rounded-xl bg-white/[0.01]" id="empty_manifest">
                <span className="text-3xl block mb-2">📻</span>
                <p className="text-sm font-bold text-white/80">Henüz sentezlenmiş haber bulunmamaktadır.</p>
                <p className="text-xs text-white/40 mt-1 max-w-sm mx-auto">
                  Sol taraftan bir bağlantı yapıştırın veya manuel metin girip 'Sesli Bülteni Sentezle' tuşuna basın.
                </p>
              </div>
            ) : loadingList ? (
              <div className="text-center py-8">
                <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#d4af37]" />
                <p className="text-xs font-mono text-white/40 mt-2">Haber veritabanı kasası açılıyor...</p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1" id="playlist_articles_list">
                {articles.map((art, idx) => {
                  const isChecked = selectedArticleIds.includes(art.id);
                  const isActiveNow = currentQueue.length > 0 && currentQueue[queueIndex]?.id === art.id;

                  return (
                    <div
                      key={art.id}
                      id={`article_container_${art.id}`}
                      onClick={() => playSingleArticleImmediate(art)}
                      className={`group p-5 bg-white/[0.02] hover:bg-white/[0.04] border transition-all cursor-pointer rounded-lg relative ${
                        isActiveNow
                          ? "border-[#d4af37]"
                          : "border-white/10 hover:border-white/20"
                      }`}
                    >
                      <div className="flex items-start gap-4">
                        {/* Queue Checklist Checkbox */}
                        <div 
                          className="mt-1"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectArticle(art.id);
                          }}
                        >
                          <div className={`w-5 h-5 rounded border flex items-center justify-center transition-all ${
                            isChecked 
                              ? "bg-[#d4af37] border-[#d4af37] text-black" 
                              : "border-white/20 bg-[#050505] hover:border-[#d4af37]"
                          }`}>
                            {isChecked && <Check className="w-3.5 h-3.5 stroke-[3px]" />}
                          </div>
                        </div>

                        {/* Article body metadata */}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1.5 text-[9px] font-mono text-[#d4af37] font-bold uppercase tracking-widest">
                            <span>{art.source || "Wired"}</span>
                            <span className="text-white/10">•</span>
                            <span>{art.length === 'quick' ? 'Hızlı Notlar' : art.length === 'detailed' ? 'Detaylı Rapor' : 'Standart Rapor'}</span>
                            <span className="text-white/10">•</span>
                            <span>{art.persona === 'anchor' ? 'Spiker' : art.persona === 'podcaster' ? 'Chill/Sakin' : art.persona === 'analyst' ? 'Analist' : 'Sıcak Yoldaş'} Tarzı</span>
                          </div>

                          <h3 className="text-base font-serif font-medium text-white/90 group-hover:text-white transition-colors truncate pr-16 leading-snug">
                            {art.title}
                          </h3>

                          {/* Action detail lines */}
                          <div className="flex items-center gap-2 text-[11px] text-white/40 mt-1.5">
                            <span className="flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 text-white/30" />
                              {formatTime(art.estimatedDuration || 90)} konuşma süresi
                            </span>
                            <span className="text-white/10">•</span>
                            <span>Spiker: {art.voice}</span>
                          </div>
                        </div>

                        {/* Layout index display marker from Sophisticated theme */}
                        <div className="flex flex-col items-end justify-between self-stretch">
                          <span className="text-sm font-light text-white/20 font-serif leading-none tracking-widest pl-2">
                            {idx < 9 ? `0${idx + 1}` : idx + 1}
                          </span>
                          
                          {/* Delete Trash Key */}
                          <button
                            type="button"
                            id={`btn_delete_summary_${art.id}`}
                            onClick={(e) => handleDeleteArticle(art.id, e)}
                            className="text-white/30 hover:text-red-400 opacity-0 group-hover:opacity-100 p-1 rounded transition-all focus:opacity-100 mt-auto"
                            title="Bülteni Sil"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* STITCH & BROADCAST TRIGGER ACTIONS */}
            {articles.length > 0 && (
              <div className="mt-6 pt-4 border-t border-white/10">
                <button
                  type="button"
                  id="btn_play_commute_program"
                  onClick={compileAndPlayCommutePlaylist}
                  disabled={isCompilingPlaylist || selectedArticleIds.length === 0}
                  className="w-full bg-white hover:bg-[#d4af37] text-black font-semibold text-xs tracking-widest uppercase py-4 rounded-lg transition-all inline-flex justify-center items-center gap-2.5 disabled:opacity-50"
                >
                  {isCompilingPlaylist ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-black" />
                      Yapay Zeka Radyo Geçişleri Hazırlanıyor...
                    </>
                  ) : (
                    <>
                      <Shuffle className="w-4 h-4" />
                      Seçilenleri Sırala ve Yayın Akışını Başlat ({selectedArticleIds.length} Haber)
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Decorative footer block */}
      <footer className="max-w-7xl mx-auto px-4 md:px-8 mt-16 py-8 border-t border-white/15 text-center text-xs text-white/30 leading-relaxed">
        <p className="font-serif italic mb-2">"Gününüzü aydınlatan akıllı ve pürüzsüz radyo haber yayınınız."</p>
        <p>© 2026 Vox Commute. Tam senkronize cihaz içi veritabanı ve yüksek kaliteli sesli bülten robotu. İyi yolculuklar, emniyetle sürün.</p>
      </footer>
    </div>
  );
}
