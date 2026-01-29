-- Add foreign key constraints to allow Supabase to join profiles
ALTER TABLE public.room_participants
ADD CONSTRAINT room_participants_user_id_fkey_profiles
FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.messages
ADD CONSTRAINT messages_user_id_fkey_profiles  
FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;