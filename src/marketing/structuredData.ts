import { productionRelease } from '../lib/productionRelease';
import { homeQuestions, meetingQuestions, setupQuestions, studentQuestions, type Question } from './faqs';
import { canonicalUrl, pages, siteUrl, type Page } from './pages';

const organization = {
    '@type': 'Organization',
    '@id': `${siteUrl}/#organization`,
    name: 'Hintio',
    url: `${siteUrl}/`,
    logo: `${siteUrl}/icon-512.png`,
    contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: 'admin@builtbygsv.in', telephone: '+91-8438365095' },
};

const website = { '@type': 'WebSite', '@id': `${siteUrl}/#website`, name: 'Hintio', url: `${siteUrl}/`, publisher: { '@id': organization['@id'] }, inLanguage: 'en' };

const offer = (name: string, price: string, description: string) => ({
    '@type': 'Offer',
    name,
    price,
    priceCurrency: 'INR',
    description,
    url: `${siteUrl}/pricing`,
    availability: 'https://schema.org/InStock',
});

const software = {
    '@type': 'SoftwareApplication',
    '@id': `${siteUrl}/#app`,
    name: 'Hintio',
    description: pages['/'].description,
    url: `${siteUrl}/`,
    image: `${siteUrl}/og.png`,
    operatingSystem: 'Windows',
    applicationCategory: 'EducationalApplication',
    softwareVersion: productionRelease.version,
    downloadUrl: `${siteUrl}/download`,
    publisher: { '@id': organization['@id'] },
    offers: [
        ...(productionRelease.freeTrialsEnabled ? [offer('Free trial', '0', 'Three sessions of up to 10 minutes each. No payment card.')] : []),
        offer('Monthly', '2049', 'Billed monthly until cancelled.'),
        offer('Yearly', '14000', 'One payment for 365 days. No automatic renewal.'),
    ],
};

const questions: Partial<Record<Page, Question[]>> = { '/': homeQuestions, '/students': studentQuestions, '/meetings': meetingQuestions, '/get-started': setupQuestions };

export function structuredData(page: Page) {
    const graph: object[] = [];
    if (page === '/') graph.push(organization, website);
    if (page === '/' || page === '/pricing' || page === '/access' || page === '/download') graph.push(software, ...(page === '/' ? [] : [organization]));
    if (page !== '/' && !pages[page].hidden)
        graph.push({
            '@type': 'BreadcrumbList',
            itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Hintio', item: `${siteUrl}/` },
                { '@type': 'ListItem', position: 2, name: pages[page].name, item: canonicalUrl(page) },
            ],
        });
    if (questions[page])
        graph.push({
            '@type': 'FAQPage',
            mainEntity: questions[page].map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })),
        });
    return graph.length ? { '@context': 'https://schema.org', '@graph': graph } : null;
}
