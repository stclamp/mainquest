import styles from "./Rows.module.css";

/** Holds the place of content on its way, at the height of the row it stands for. */
export function Skeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={styles.skeletonRow} />
      ))}
    </div>
  );
}
