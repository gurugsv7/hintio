import { ArrowUpRight, KeyRound } from 'lucide-react';
import { Button } from './ui';

export default function Closing({ title, action }: { title: string; action: string }) {
    return (
        <section className="wrap closing">
            <h2>{title}</h2>
            <div className="hero-actions">
                <Button tone="outline" to="/shortcuts">
                    {action}
                    <ArrowUpRight size={18} />
                </Button>
                <Button to="/pricing">
                    Get your access key <KeyRound size={17} />
                </Button>
            </div>
        </section>
    );
}
