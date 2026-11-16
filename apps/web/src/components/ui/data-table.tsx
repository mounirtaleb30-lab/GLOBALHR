'use client';

import { type ColumnDef, flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './button';

export interface CursorPagination {
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  labels: { previous: string; next: string };
}

/**
 * Table générique en mode « manuel » : tri, filtres et pagination sont faits par l'API
 * (pagination serveur obligatoire — docs/07 §6).
 */
export function DataTable<T>({
  columns,
  data,
  emptyLabel,
  loading,
  loadingLabel,
  pagination,
  onRowClick,
  caption,
}: {
  columns: ColumnDef<T, unknown>[];
  data: T[];
  emptyLabel: string;
  loading?: boolean;
  loadingLabel: string;
  pagination?: CursorPagination;
  onRowClick?: (row: T) => void;
  caption: string;
}) {
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
  });

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-2xl border bg-card shadow-[var(--shadow-card)]">
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="border-b bg-muted/60 text-start text-xs font-medium text-muted-foreground">
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => (
                  <th key={header.id} scope="col" className="px-4 py-3 text-start font-medium">
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  {loadingLabel}
                </td>
              </tr>
            ) : table.getRowModel().rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  {emptyLabel}
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  className={
                    onRowClick
                      ? 'cursor-pointer border-b transition-colors last:border-0 hover:bg-primary-soft/50'
                      : 'border-b transition-colors last:border-0 hover:bg-muted/40'
                  }
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-4 py-3 align-middle text-foreground">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {pagination && (pagination.hasPrevious || pagination.hasNext) && (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!pagination.hasPrevious}
            onClick={pagination.onPrevious}
          >
            <ChevronLeft aria-hidden className="rtl:rotate-180" />
            {pagination.labels.previous}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!pagination.hasNext}
            onClick={pagination.onNext}
          >
            {pagination.labels.next}
            <ChevronRight aria-hidden className="rtl:rotate-180" />
          </Button>
        </div>
      )}
    </div>
  );
}
