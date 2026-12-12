import { ButtonLink } from '@/components/ui/Button';

export default function NotFoundPage() {
  return (
    <div className="grid place-items-center px-6 py-32 text-center">
      <p className="text-sm font-semibold text-accent">404</p>
      <h1 className="mt-2 text-3xl font-bold">This page fell off the reel</h1>
      <p className="mt-2 text-muted">The page you’re looking for doesn’t exist or has moved.</p>
      <ButtonLink to="/" className="mt-6">Back to home</ButtonLink>
    </div>
  );
}
