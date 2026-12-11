import { AUTHOR } from '../about';

/** Copyright line at the bottom of the Findings and Data pages. */
export function PageFooter() {
  return (
    <footer className="page-footer">
      <span>© 2026 {AUTHOR}</span>
    </footer>
  );
}
