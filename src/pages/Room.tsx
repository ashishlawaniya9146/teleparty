import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Play, Pause, Volume2, VolumeX, Users, MessageCircle, 
  Copy, Crown, LogOut, Send, Link as LinkIcon
} from 'lucide-react';
import YouTube, { YouTubePlayer, YouTubeEvent } from 'react-youtube';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';

interface Message {
  id: string;
  content: string;
  user_id: string;
  message_type: string | null;
  created_at: string | null;
  profiles?: {
    username: string | null;
  } | null;
}

interface Participant {
  id: string;
  user_id: string;
  is_online: boolean | null;
  profiles?: {
    username: string | null;
    avatar_url: string | null;
  } | null;
}

interface Room {
  id: string;
  name: string;
  invite_code: string;
  host_id: string | null;
  video_url: string | null;
  video_type: string | null;
  is_playing: boolean | null;
  playback_time: number | null;
}

export default function WatchRoom() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  
  const [room, setRoom] = useState<Room | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [showChat, setShowChat] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  
  const playerRef = useRef<YouTubePlayer | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastSyncRef = useRef<number>(0);

  const isHost = room?.host_id === user?.id;

  // Extract YouTube video ID from URL
  const getVideoId = (url: string): string | null => {
    if (!url) return null;
    const regex = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/;
    const match = url.match(regex);
    return match ? match[1] : null;
  };

  const videoId = room?.video_url ? getVideoId(room.video_url) : null;

  // Fetch room data
  useEffect(() => {
    if (!roomId || !user) return;

    const fetchRoom = async () => {
      try {
        const { data: roomData, error } = await supabase
          .from('rooms')
          .select('*')
          .eq('id', roomId)
          .single();

        if (error || !roomData) {
          toast.error('Room not found');
          navigate('/dashboard');
          return;
        }

        setRoom(roomData as Room);

        // Fetch participants with profiles
        const { data: participantsData } = await supabase
          .from('room_participants')
          .select(`
            id,
            user_id,
            is_online,
            profiles (username, avatar_url)
          `)
          .eq('room_id', roomId);

        setParticipants((participantsData || []) as Participant[]);

        // Fetch messages
        const { data: messagesData } = await supabase
          .from('messages')
          .select(`
            id,
            content,
            user_id,
            message_type,
            created_at,
            profiles (username)
          `)
          .eq('room_id', roomId)
          .order('created_at', { ascending: true })
          .limit(100);

        setMessages((messagesData || []) as Message[]);
        setLoading(false);
      } catch (error) {
        console.error('Error fetching room:', error);
        toast.error('Failed to load room');
      }
    };

    fetchRoom();
  }, [roomId, user, navigate]);

  // Set up realtime subscriptions
  useEffect(() => {
    if (!roomId) return;

    const channel = supabase
      .channel(`room:${roomId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
        (payload) => {
          if (payload.eventType === 'UPDATE') {
            const newRoom = payload.new as Room;
            setRoom(newRoom);
            
            // Sync video if not host
            if (!isHost && playerRef.current) {
              const now = Date.now();
              if (now - lastSyncRef.current > 2000) {
                lastSyncRef.current = now;
                
                if (newRoom.is_playing) {
                  playerRef.current.playVideo();
                } else {
                  playerRef.current.pauseVideo();
                }
                
                const currentTime = playerRef.current.getCurrentTime();
                if (Math.abs(currentTime - (newRoom.playback_time || 0)) > 2) {
                  playerRef.current.seekTo(newRoom.playback_time || 0, true);
                }
              }
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` },
        async (payload) => {
          if (payload.eventType === 'INSERT') {
            const newMsg = payload.new as { id: string };
            const { data: fullMsg } = await supabase
              .from('messages')
              .select(`id, content, user_id, message_type, created_at, profiles (username)`)
              .eq('id', newMsg.id)
              .single();
            
            if (fullMsg) {
              setMessages((prev) => [...prev, fullMsg as Message]);
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'room_participants', filter: `room_id=eq.${roomId}` },
        async () => {
          const { data: participantsData } = await supabase
            .from('room_participants')
            .select(`id, user_id, is_online, profiles (username, avatar_url)`)
            .eq('room_id', roomId);
          
          setParticipants((participantsData || []) as Participant[]);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [roomId, isHost]);

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Sync playback state (host only)
  const syncPlayback = useCallback(async (isPlaying: boolean, time?: number) => {
    if (!isHost || !roomId) return;
    
    if (syncTimeoutRef.current) {
      clearTimeout(syncTimeoutRef.current);
    }

    syncTimeoutRef.current = setTimeout(async () => {
      const currentTime = time ?? (playerRef.current?.getCurrentTime() || 0);
      
      await supabase
        .from('rooms')
        .update({
          is_playing: isPlaying,
          playback_time: currentTime,
        })
        .eq('id', roomId);
    }, 100);
  }, [isHost, roomId]);

  const handlePlayerStateChange = (event: YouTubeEvent) => {
    if (!isHost) return;
    
    const state = event.data;
    if (state === 1) { // Playing
      syncPlayback(true);
    } else if (state === 2) { // Paused
      syncPlayback(false);
    }
  };

  const handlePlayerReady = (event: YouTubeEvent) => {
    playerRef.current = event.target;
    
    if (room?.playback_time && room.playback_time > 0) {
      event.target.seekTo(room.playback_time, true);
    }
    
    if (!room?.is_playing) {
      event.target.pauseVideo();
    }

    if (isMuted) {
      event.target.mute();
    }
  };

  const setVideo = async () => {
    if (!videoUrl.trim() || !isHost) return;

    const id = getVideoId(videoUrl);
    if (!id) {
      toast.error('Invalid YouTube URL');
      return;
    }

    await supabase
      .from('rooms')
      .update({
        video_url: videoUrl,
        playback_time: 0,
        is_playing: false,
      })
      .eq('id', roomId);

    toast.success('Video updated!');
    setVideoUrl('');
  };

  const sendMessage = async () => {
    if (!newMessage.trim() || !user) return;

    const { error } = await supabase.from('messages').insert({
      room_id: roomId!,
      user_id: user.id,
      content: newMessage.trim(),
    });

    if (error) {
      toast.error('Failed to send message');
    } else {
      setNewMessage('');
    }
  };

  const leaveRoom = async () => {
    if (!user || !roomId) return;

    await supabase
      .from('room_participants')
      .delete()
      .eq('room_id', roomId)
      .eq('user_id', user.id);

    navigate('/dashboard');
  };

  const copyInviteLink = () => {
    if (!room) return;
    const link = `${window.location.origin}/join/${room.invite_code}`;
    navigator.clipboard.writeText(link);
    toast.success('Invite link copied!');
  };

  const toggleMute = () => {
    if (playerRef.current) {
      if (isMuted) {
        playerRef.current.unMute();
      } else {
        playerRef.current.mute();
      }
      setIsMuted(!isMuted);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-muted-foreground">Loading room...</div>
      </div>
    );
  }

  if (!room) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <h2 className="text-xl font-semibold mb-4">Room not found</h2>
          <Button asChild>
            <Link to="/dashboard">Back to Dashboard</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* Header */}
      <header className="border-b border-border bg-card/50 backdrop-blur-xl sticky top-0 z-50">
        <div className="container mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link to="/dashboard" className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-r from-primary to-accent flex items-center justify-center">
                <Play className="w-4 h-4 text-primary-foreground fill-current" />
              </div>
            </Link>
            <div>
              <h1 className="font-semibold text-sm">{room.name}</h1>
              <p className="text-xs text-muted-foreground flex items-center gap-1">
                {isHost && <Crown className="w-3 h-3 text-yellow-500" />}
                {participants.length} watching
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" onClick={copyInviteLink}>
                  <Copy className="w-4 h-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Copy invite link</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button 
                  variant={showChat ? "default" : "ghost"} 
                  size="icon" 
                  onClick={() => setShowChat(!showChat)}
                >
                  <MessageCircle className="w-4 h-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Toggle chat</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" onClick={leaveRoom}>
                  <LogOut className="w-4 h-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Leave room</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Video Area */}
        <div className="flex-1 flex flex-col p-4">
          {/* Video Player */}
          <div className="video-container flex-1 min-h-0">
            {videoId ? (
              <YouTube
                videoId={videoId}
                opts={{
                  width: '100%',
                  height: '100%',
                  playerVars: {
                    autoplay: room.is_playing ? 1 : 0,
                    controls: isHost ? 1 : 0,
                    modestbranding: 1,
                    rel: 0,
                  },
                }}
                onReady={handlePlayerReady}
                onStateChange={handlePlayerStateChange}
                className="absolute inset-0"
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center bg-muted rounded-xl">
                <div className="text-center p-8">
                  <Play className="w-16 h-16 mx-auto mb-4 text-muted-foreground" />
                  <h3 className="text-lg font-semibold mb-2">No video loaded</h3>
                  {isHost ? (
                    <p className="text-muted-foreground">Add a YouTube video to start watching</p>
                  ) : (
                    <p className="text-muted-foreground">Waiting for the host to add a video</p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Video Controls */}
          <div className="mt-4 glass-panel rounded-xl p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={toggleMute}
                >
                  {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </Button>
                
                {!isHost && (
                  <span className="text-xs text-muted-foreground">
                    Host controls playback
                  </span>
                )}
              </div>

              {isHost && (
                <Dialog>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm">
                      <LinkIcon className="w-4 h-4 mr-2" />
                      Change Video
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="glass-panel border-border">
                    <DialogHeader>
                      <DialogTitle>Add YouTube Video</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 pt-4">
                      <div className="space-y-2">
                        <Label>YouTube URL</Label>
                        <Input
                          placeholder="https://youtube.com/watch?v=..."
                          value={videoUrl}
                          onChange={(e) => setVideoUrl(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && setVideo()}
                        />
                      </div>
                      <Button variant="hero" className="w-full" onClick={setVideo}>
                        Load Video
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              )}
            </div>
          </div>
        </div>

        {/* Chat Sidebar */}
        <AnimatePresence>
          {showChat && (
            <motion.aside
              className="w-80 border-l border-border bg-card/50 flex flex-col"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 320, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              {/* Participants */}
              <div className="p-4 border-b border-border">
                <div className="flex items-center gap-2 mb-3">
                  <Users className="w-4 h-4 text-muted-foreground" />
                  <span className="text-sm font-medium">Participants ({participants.length})</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {participants.map((p) => (
                    <Tooltip key={p.id}>
                      <TooltipTrigger>
                        <div className="relative">
                          <Avatar className="w-8 h-8">
                            <AvatarFallback className="bg-primary/20 text-primary text-xs">
                              {(p.profiles?.username || 'U').charAt(0).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          {p.user_id === room.host_id && (
                            <Crown className="absolute -top-1 -right-1 w-3 h-3 text-yellow-500" />
                          )}
                          <span className="absolute bottom-0 right-0 w-2 h-2 rounded-full bg-online border border-background" />
                        </div>
                      </TooltipTrigger>
                      <TooltipContent>
                        {p.profiles?.username || 'Unknown'}
                        {p.user_id === room.host_id && ' (Host)'}
                      </TooltipContent>
                    </Tooltip>
                  ))}
                </div>
              </div>

              {/* Messages */}
              <ScrollArea className="flex-1 p-4">
                <div className="space-y-4">
                  {messages.map((msg) => (
                    <motion.div
                      key={msg.id}
                      className="message-enter"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                    >
                      <div className="flex items-start gap-2">
                        <Avatar className="w-6 h-6 flex-shrink-0">
                          <AvatarFallback className="bg-primary/20 text-primary text-xs">
                            {(msg.profiles?.username || 'U').charAt(0).toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-baseline gap-2">
                            <span className="text-sm font-medium text-primary">
                              {msg.profiles?.username || 'Unknown'}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {msg.created_at && new Date(msg.created_at).toLocaleTimeString([], { 
                                hour: '2-digit', 
                                minute: '2-digit' 
                              })}
                            </span>
                          </div>
                          <p className="text-sm text-foreground/90 break-words">
                            {msg.content}
                          </p>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                  <div ref={messagesEndRef} />
                </div>
              </ScrollArea>

              {/* Message Input */}
              <div className="p-4 border-t border-border">
                <div className="flex gap-2">
                  <Input
                    placeholder="Send a message..."
                    value={newMessage}
                    onChange={(e) => setNewMessage(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
                    className="flex-1"
                  />
                  <Button size="icon" onClick={sendMessage} disabled={!newMessage.trim()}>
                    <Send className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
