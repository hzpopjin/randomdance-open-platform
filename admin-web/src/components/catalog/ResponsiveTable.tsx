import { Grid, Table } from 'antd';
import type { TableProps } from 'antd';
import type { ReactNode } from 'react';

type Props<T> = Omit<TableProps<T>, 'columns'> & {
  columns: { title: string; width?: number | string; render: (_: unknown, row: T) => ReactNode }[];
};

// Keep actions and preview controls mounted only once. Pagination, loading and row
// keys still belong to Table, including when a row becomes a single mobile card.
export default function ResponsiveTable<T extends object>({ columns, scroll, ...props }: Props<T>) {
  const wide = Grid.useBreakpoint().md;
  if (wide) return <Table<T> {...props} columns={columns} scroll={scroll} />;
  return <Table<T> {...props} showHeader={false} size="small" tableLayout="fixed"
    columns={[{ render: (_, row) => <article className="catalog-stack">
      {columns.map(({ title, render }, i) => <div key={title}>
        {i !== 0 && <div className="catalog-stack-label">{title}</div>}
        {render(undefined, row)}
      </div>)}
    </article> }]} />;
}
