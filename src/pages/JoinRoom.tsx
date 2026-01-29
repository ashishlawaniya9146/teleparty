import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Play, ArrowLeft, Users, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';

export default function JoinRoom() {
  const { code } = useParams();
  const [inviteCode, setInviteCode] = useState(code || '');
  const [loading, setLoading] = useState(false);
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (code) {
      handleJoin();
    }
  }, [code, user]);

  const handleJoin = async () => {
    if (!inviteCode.trim()) {
      toast.error('Please enter an invite code');
      return;
    }

    if (!user) {
      // Store the code and redirect to auth
      sessionStorage.setItem('pendingRoomCode', inviteCode);
      navigate('/auth');
      return;
    }

    setLoading(true);
    try {
      // Find room by invite code
      const { data: room, error: roomError } = await supabase
        .from('rooms')
        .select('*')
        .eq('invite_code', inviteCode.trim())
        .single();

      if (roomError || !room) {
        toast.error('Room not found. Please check the invite code.');
        setLoading(false);
        return;
      }

      // Check if already a participant
      const { data: existing } = await supabase
        .from('room_participants')
        .select('*')
        .eq('room_id', room.id)
        .eq('user_id', user.id)
        .single();

      if (!existing) {
        // Add as participant
        const { error: joinError } = await supabase
          .from('room_participants')
          .insert({
            room_id: room.id,
            user_id: user.id,
          });

        if (joinError) throw joinError;
      }

      toast.success('Joined room!');
      navigate(`/room/${room.id}`);
    } catch (error) {
      console.error('Error joining room:', error);
      toast.error('Failed to join room');
    } finally {
      setLoading(false);
    }
  };

  // Check for pending room code after auth
  useEffect(() => {
    if (user) {
      const pendingCode = sessionStorage.getItem('pendingRoomCode');
      if (pendingCode) {
        setInviteCode(pendingCode);
        sessionStorage.removeItem('pendingRoomCode');
      }
    }
  }, [user]);

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      {/* Background Effects */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary/10 rounded-full blur-[120px]" />
        <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-accent/10 rounded-full blur-[120px]" />
      </div>

      <motion.div
        className="w-full max-w-md relative z-10"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
      >
        <Button variant="ghost" asChild className="mb-6">
          <Link to="/">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Home
          </Link>
        </Button>

        <div className="glass-panel p-8 rounded-2xl">
          <div className="flex items-center justify-center gap-3 mb-8">
            <div className="w-12 h-12 rounded-xl bg-gradient-primary flex items-center justify-center">
              <Users className="w-6 h-6 text-primary-foreground" />
            </div>
          </div>

          <h1 className="text-2xl font-display font-bold text-center mb-2">
            Join a Watch Party
          </h1>
          <p className="text-muted-foreground text-center mb-8">
            Enter the invite code to join your friends
          </p>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="inviteCode">Invite Code</Label>
              <Input
                id="inviteCode"
                placeholder="e.g., abc123de"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleJoin()}
                className="text-center text-lg tracking-wider"
              />
            </div>

            <Button 
              variant="hero" 
              className="w-full" 
              size="lg" 
              onClick={handleJoin}
              disabled={loading}
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Joining...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  Join Room
                </>
              )}
            </Button>
          </div>

          {!user && (
            <p className="mt-6 text-center text-sm text-muted-foreground">
              You'll need to sign in to join a room
            </p>
          )}
        </div>
      </motion.div>
    </div>
  );
}
