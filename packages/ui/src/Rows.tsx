import type { ComponentProps, ReactNode } from "react";
import styles from "./Rows.module.css";

interface TableProps {
  /** Column names, in the order of the cells. */
  columns: string[];
  children: ReactNode;
}

/** A table on a computer, a list of two-line entries on a phone. */
export function Table({ columns, children }: TableProps) {
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

export function TableRow({ children }: { children: ReactNode }) {
  return <tr className={styles.tableRow}>{children}</tr>;
}

export function TableCell({
  title,
  children,
}: {
  /** The full text, for when it is cut off with an ellipsis. */
  title?: string;
  children: ReactNode;
}) {
  return (
    <td className={styles.cell} {...(title === undefined ? {} : { title })}>
      {children}
    </td>
  );
}

export function Rows(props: ComponentProps<"ul">) {
  return <ul {...props} className={styles.rows} />;
}

/** One entry with its text on the left and what can be done with it on the right. */
export function Row({ children }: { children: ReactNode }) {
  return <li className={styles.row}>{children}</li>;
}

export function RowActions({ children }: { children: ReactNode }) {
  return <div className={styles.rowActions}>{children}</div>;
}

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
