import { Hero } from '@/components/landing/Hero';
import { Navbar } from '@/components/landing/Navbar';

const Index = () => {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <Hero />
    </div>
  );
};

export default Index;
