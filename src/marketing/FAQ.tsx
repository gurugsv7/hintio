import { useCurrency } from '../lib/currency';
import { useHoliday } from './Holiday';
import type { Question } from './faqs';

export default function FAQ({ items, title = 'Before you install.' }: { items: Question[]; title?: string }) {
    const holiday = useHoliday();
    const usd = useCurrency() === 'USD';
    return (
        <section className="hi-faq wrap">
            <h2>{title}</h2>
            {items.map(([question, answer]) => (
                <details key={question}>
                    <summary>
                        {question}
                        <span aria-hidden="true">+</span>
                    </summary>
                    <p>
                        {answer}
                        {question === 'When does my access expire?' && holiday && (
                            <>
                                {' '}
                                The holiday offer is one payment of {usd ? 'about $22 (₹2,049, charged in rupees)' : '₹2,049'} for 60 days, available until 5
                                January 2027, with no automatic renewal.
                            </>
                        )}
                    </p>
                </details>
            ))}
        </section>
    );
}
