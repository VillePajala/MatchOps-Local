import Image from 'next/image';
import { playBadge, playStoreUrl } from '@/lib/site';

/** The official Google Play badge, linked to the store listing (the placement tags the link). */
export default function PlayBadge({
  placement,
  locale,
  alt,
  className,
  priority = false,
}: {
  placement: string;
  locale: string;
  alt: string;
  className: string;
  priority?: boolean;
}) {
  return (
    <a
      href={playStoreUrl(placement, locale)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-block hover:scale-105 transition-transform drop-shadow-lg"
    >
      <Image src={playBadge(locale)} alt={alt} width={646} height={250} className={className} priority={priority} />
    </a>
  );
}
