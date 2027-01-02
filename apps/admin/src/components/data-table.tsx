"use client";

/**
 * The admin's one table: search, sortable columns, filter menus with counts, pagination, a
 * column chooser, CSV export, and loading / empty / error states. Rows can open a detail view
 * (click or Enter). Built on TanStack Table, like Foundry's data table.
 *
 *   <DataTable tableId="syllabus" columns={columns} data={rows} onRowClick={open} />
 *
 * Columns are TanStack column definitions; `meta` adds the admin's extras:
 *   { label: "Status", filter: "select", align: "end", csv: (row) => row.status }
 * A select filter lists the column's values with how many rows have each; give
 * `filterOptions` to fix their labels and order.
 *
 * Lists too long to load whole pass `remote`: the server then searches, sorts and pages, and
 * `data` is just the page on screen.
 */
import {
  columnFacetingFeature,
  columnFilteringFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_equals,
  filterFn_includesString,
  flexRender,
  globalFilteringFeature,
  metaHelper,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  useTable,
  type Column,
  type ColumnDef,
  type ColumnFiltersState,
  type ColumnVisibilityState,
  type PaginationState,
  type Row,
  type RowData,
  type SortingState,
  type TableFeatures,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUpDown,
  Columns3,
  Download,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { useDeferredValue, useMemo, useState, type ReactNode } from "react";

import { Button, cx } from "./ui";

export interface FilterOption {
  value: string;
  label: string;
}

export interface DataTableColumnMeta {
  /** Name in menus and the CSV header when `header` isn't plain text. */
  label?: string;
  /** Adds a filter menu for this column; `select` matches the cell value exactly. */
  filter?: "select";
  /** Fixed labels and order for the filter menu; otherwise the column's values are listed. */
  filterOptions?: FilterOption[];
  align?: "start" | "center" | "end";
  /** The value written to CSV; defaults to the cell's value. */
  csv?: (value: unknown) => string | number | null;
  /** The column can't be hidden (e.g. the name column). */
  alwaysVisible?: boolean;
}

/** A row matches when its value, as text, equals the filter value. */
function exactMatch<TFeatures extends TableFeatures, TData extends RowData>(
  row: Row<TFeatures, TData>,
  columnId: string,
  filterValue: unknown,
): boolean {
  return String(row.getValue(columnId)) === String(filterValue);
}

const features = tableFeatures({
  columnFilteringFeature,
  columnFacetingFeature,
  globalFilteringFeature,
  rowSortingFeature,
  rowPaginationFeature,
  columnVisibilityFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  filterFns: { includesString: filterFn_includesString, equals: filterFn_equals, exactMatch },
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
    datetime: sortFn_datetime,
    text: sortFn_text,
  },
  columnMeta: metaHelper<DataTableColumnMeta>(),
});

type Features = typeof features;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- columns hold different value types
export type DataTableColumn<TData extends RowData> = ColumnDef<Features, TData, any>;
type TableColumn<TData extends RowData> = Column<Features, TData, unknown>;

/** Typed column builder: `const col = columnHelper<Row>(); col.accessor("name", {...})`. */
export function columnHelper<TData extends RowData>() {
  return createColumnHelper<Features, TData>();
}

/** What a remote table is showing; ask the server for exactly this. */
export interface RemoteQuery {
  search: string;
  sorting: SortingState;
  pageIndex: number;
  pageSize: number;
}

export interface DataTableProps<TData extends RowData> {
  columns: DataTableColumn<TData>[];
  data: TData[] | undefined;
  getRowId?: (row: TData, index: number) => string;
  /** Remembers page size, sorting and hidden columns in this browser under this name. */
  tableId: string;
  initialSorting?: SortingState;
  /** Opens the row's details: clicking the row, or Enter on it. */
  onRowClick?: (row: TData) => void;
  /** Accessible name for a row, e.g. its title, used in "Open …". */
  rowLabel?: (row: TData) => string;
  searchPlaceholder?: string;
  /** Extra controls on the right of the toolbar (buttons that add things, etc.). */
  actions?: ReactNode;
  pageSizes?: number[];
  isLoading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: { title: string; description?: ReactNode };
  /** File name for CSV export (without .csv); leave out to hide the button. */
  exportName?: string;
  /**
   * The server does the searching, sorting and paging. Keep the query in state (`onChange`) and
   * fetch by it. Columns the server can't sort need `enableSorting: false`.
   */
  remote?: {
    query: RemoteQuery;
    onChange: (query: RemoteQuery) => void;
    /** Rows matching on the server, over all pages. */
    total: number;
    /** Filters beside the search box; going back to the first page is up to them. */
    filters?: ReactNode;
  };
  /** Extra classes for a row, e.g. to dim switched-off items. */
  rowClassName?: (row: TData) => string | undefined;
}

interface Saved {
  pageSize?: number;
  sorting?: SortingState;
  hidden?: ColumnVisibilityState;
}

function useSaved(tableId: string): [Saved, (next: Saved) => void] {
  const key = `examprep.table.${tableId}`;
  const [saved, setSaved] = useState<Saved>(() => {
    if (typeof window === "undefined") return {};
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") as Saved;
    } catch {
      return {};
    }
  });
  const update = (next: Saved) => {
    setSaved(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage can be full or blocked: the table still works, it just won't remember.
    }
  };
  return [saved, update];
}

const label = <TData extends RowData>(column: TableColumn<TData>) =>
  column.columnDef.meta?.label ??
  (typeof column.columnDef.header === "string" ? column.columnDef.header : column.id);

export function DataTable<TData extends RowData>({
  columns,
  data,
  getRowId,
  tableId,
  initialSorting = [],
  onRowClick,
  rowLabel,
  searchPlaceholder = "Search",
  actions,
  pageSizes = [10, 25, 50, 100],
  isLoading = false,
  error,
  onRetry,
  empty = { title: "Nothing here yet" },
  exportName,
  rowClassName,
  remote,
}: DataTableProps<TData>) {
  const [saved, save] = useSaved(tableId);
  const [localSearch, setLocalSearch] = useState("");
  const search = remote?.query.search ?? localSearch;
  const deferredSearch = useDeferredValue(search);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [localSorting, setLocalSorting] = useState<SortingState>(saved.sorting ?? initialSorting);
  const sorting = remote?.query.sorting ?? localSorting;
  const [localPagination, setLocalPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: saved.pageSize ?? pageSizes[0] ?? 10,
  });
  const pagination: PaginationState = remote
    ? { pageIndex: remote.query.pageIndex, pageSize: remote.query.pageSize }
    : localPagination;
  const visibility = saved.hidden ?? {};

  /** A new search or order starts again at the first page. */
  function setSearch(next: string) {
    if (remote) remote.onChange({ ...remote.query, search: next, pageIndex: 0 });
    else {
      setLocalSearch(next);
      setLocalPagination((p) => (p.pageIndex === 0 ? p : { ...p, pageIndex: 0 }));
    }
  }

  const prepared = useMemo(
    () =>
      columns.map((column) =>
        column.meta?.filter === "select" && !column.filterFn
          ? { ...column, filterFn: "exactMatch" as const }
          : column,
      ),
    [columns],
  );

  const table = useTable({
    features,
    data: data ?? [],
    columns: prepared,
    getRowId,
    ...(remote
      ? {
          manualFiltering: true,
          manualSorting: true,
          manualPagination: true,
          rowCount: remote.total,
        }
      : {}),
    state: {
      sorting,
      columnFilters,
      globalFilter: deferredSearch,
      pagination,
      columnVisibility: visibility,
    },
    onSortingChange: (updater) => {
      const next = typeof updater === "function" ? updater(sorting) : updater;
      if (remote) remote.onChange({ ...remote.query, sorting: next, pageIndex: 0 });
      else {
        setLocalSorting(next);
        save({ ...saved, sorting: next });
      }
    },
    onColumnFiltersChange: (updater) => {
      setColumnFilters(updater);
      setLocalPagination((p) => ({ ...p, pageIndex: 0 }));
    },
    onPaginationChange: (updater) => {
      const next = typeof updater === "function" ? updater(pagination) : updater;
      if (remote) remote.onChange({ ...remote.query, ...next });
      else setLocalPagination(next);
      if (next.pageSize !== pagination.pageSize) save({ ...saved, pageSize: next.pageSize });
    },
    onColumnVisibilityChange: (updater) => {
      const next = typeof updater === "function" ? updater(visibility) : updater;
      save({ ...saved, hidden: next });
    },
  });

  const rows = table.getRowModel().rows;
  const visibleColumns = table.getVisibleLeafColumns();
  const filterColumns = table
    .getAllLeafColumns()
    .filter((column) => column.columnDef.meta?.filter && column.getCanFilter());
  const total = remote ? remote.total : (data?.length ?? 0);
  const matching = remote ? remote.total : table.getFilteredRowModel().rows.length;
  const isFiltered = deferredSearch !== "" || columnFilters.length > 0;

  function exportCsv() {
    const cols = table.getAllLeafColumns().filter((c) => c.getIsVisible());
    const escape = (value: unknown) => {
      const text = value === null || value === undefined ? "" : String(value);
      return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    const lines = [
      cols.map((c) => escape(label(c))).join(","),
      ...table.getFilteredRowModel().rows.map((row) =>
        cols
          .map((c) => {
            const value = row.getValue(c.id);
            return escape(c.columnDef.meta?.csv ? c.columnDef.meta.csv(value) : value);
          })
          .join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${exportName ?? tableId}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <div className="overflow-hidden rounded-card border border-border bg-surface">
      {/* Toolbar: search, filters, then actions on the right. */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
        <div className="relative w-full sm:w-64">
          <Search
            size={16}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-text-muted"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="h-9 w-full rounded-lg border border-border bg-surface pr-3 pl-8 text-sm placeholder:text-text-muted"
          />
        </div>
        {remote?.filters}
        {filterColumns.map((column) => (
          <SelectFilter key={column.id} column={column} />
        ))}
        {isFiltered ? (
          <Button
            variant="ghost"
            className="h-9"
            onClick={() => {
              setSearch("");
              table.resetColumnFilters();
            }}
          >
            <RotateCcw size={14} aria-hidden />
            Reset
          </Button>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {actions}
          <ColumnsMenu columns={table.getAllLeafColumns()} />
          {exportName ? (
            <Button className="h-9" onClick={exportCsv} title="Download the rows shown as CSV">
              <Download size={15} aria-hidden />
              <span className="hidden sm:inline">CSV</span>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-surface-muted/60">
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id} className="border-b border-border">
                {group.headers.map((header) => {
                  const column = header.column;
                  const align = column.columnDef.meta?.align;
                  const sorted = column.getIsSorted();
                  const Icon =
                    sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ChevronsUpDown;
                  const title = header.isPlaceholder
                    ? null
                    : flexRender(column.columnDef.header, header.getContext());
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={
                        sorted === "asc"
                          ? "ascending"
                          : sorted === "desc"
                            ? "descending"
                            : undefined
                      }
                      className={cx(
                        "px-4 py-2.5 text-left text-xs font-semibold tracking-wide whitespace-nowrap text-text-muted uppercase",
                        align === "end" && "text-right",
                        align === "center" && "text-center",
                      )}
                    >
                      {column.getCanSort() ? (
                        <button
                          type="button"
                          onClick={column.getToggleSortingHandler()}
                          className={cx(
                            "-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 uppercase hover:text-text",
                            sorted && "text-text",
                          )}
                        >
                          {title}
                          <Icon size={13} className={sorted ? "" : "opacity-40"} aria-hidden />
                        </button>
                      ) : (
                        title
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {isLoading ? (
              Array.from({ length: 5 }, (_, i) => (
                <tr key={i} className="border-b border-border last:border-0">
                  {visibleColumns.map((column) => (
                    <td key={column.id} className="px-4 py-3">
                      <div className="h-4 animate-pulse rounded bg-surface-muted" />
                    </td>
                  ))}
                </tr>
              ))
            ) : error ? (
              <tr>
                <td colSpan={visibleColumns.length} className="px-4 py-10 text-center">
                  <p className="font-semibold text-wrong">Couldn’t load this list.</p>
                  <p className="mt-1 text-text-muted">
                    {error instanceof Error ? error.message : String(error)}
                  </p>
                  {onRetry ? (
                    <Button className="mt-3" onClick={onRetry}>
                      Try again
                    </Button>
                  ) : null}
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={visibleColumns.length} className="px-4 py-12 text-center">
                  {isFiltered ? (
                    <>
                      <p className="font-semibold">No rows match</p>
                      <p className="mt-1 text-text-muted">Change the search or filters.</p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold">{empty.title}</p>
                      {empty.description ? (
                        <div className="mx-auto mt-1 max-w-md text-text-muted">
                          {empty.description}
                        </div>
                      ) : null}
                    </>
                  )}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-label={onRowClick && rowLabel ? `Open ${rowLabel(row.original)}` : undefined}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (event) => {
                          if (event.key === "Enter" && event.target === event.currentTarget)
                            onRowClick(row.original);
                        }
                      : undefined
                  }
                  className={cx(
                    "border-b border-border last:border-0",
                    onRowClick &&
                      "cursor-pointer hover:bg-surface-muted/60 focus-visible:bg-surface-muted/60",
                    rowClassName?.(row.original),
                  )}
                >
                  {row.getVisibleCells().map((cell) => {
                    const align = cell.column.columnDef.meta?.align;
                    return (
                      <td
                        key={cell.id}
                        className={cx(
                          "px-4 py-2.5 align-middle",
                          align === "end" && "text-right tabular-nums",
                          align === "center" && "text-center",
                        )}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Footer: how many rows, page size, pages. */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-muted/40 px-3 py-2 text-sm text-text-muted">
        <p aria-live="polite">
          {matching === 0 ? (
            "No rows"
          ) : (
            <>
              Showing{" "}
              <span className="font-semibold text-text tabular-nums">
                {pagination.pageIndex * pagination.pageSize + 1}–
                {Math.min((pagination.pageIndex + 1) * pagination.pageSize, matching)}
              </span>{" "}
              of <span className="font-semibold text-text tabular-nums">{matching}</span>
              {isFiltered && matching !== total ? ` (filtered from ${total})` : ""}
            </>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            Rows
            <select
              value={pagination.pageSize}
              onChange={(event) => table.setPageSize(Number(event.target.value))}
              className="h-8 rounded-lg border border-border bg-surface px-2 text-sm"
            >
              {pageSizes.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <span className="tabular-nums">
            Page {pagination.pageIndex + 1} of {Math.max(table.getPageCount(), 1)}
          </span>
          <div className="flex items-center gap-1">
            {(
              [
                ["First page", ChevronsLeft, () => table.firstPage(), table.getCanPreviousPage()],
                [
                  "Previous page",
                  ChevronLeft,
                  () => table.previousPage(),
                  table.getCanPreviousPage(),
                ],
                ["Next page", ChevronRight, () => table.nextPage(), table.getCanNextPage()],
                ["Last page", ChevronsRight, () => table.lastPage(), table.getCanNextPage()],
              ] as const
            ).map(([name, Icon, go, can]) => (
              <button
                key={name}
                type="button"
                aria-label={name}
                title={name}
                disabled={!can}
                onClick={go}
                className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-surface hover:bg-surface-muted disabled:opacity-40"
              >
                <Icon size={15} aria-hidden />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function SelectFilter<TData extends RowData>({ column }: { column: TableColumn<TData> }) {
  const meta = column.columnDef.meta;
  const name = label(column);
  const value = column.getFilterValue();
  const counts = column.getFacetedUniqueValues();
  const options: FilterOption[] =
    meta?.filterOptions ??
    [...counts.keys()]
      .filter((key) => key !== null && key !== undefined && key !== "")
      .map((key) => ({ value: String(key), label: String(key) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  const count = (option: string) =>
    [...counts.entries()].find(([key]) => String(key) === option)?.[1] ?? 0;
  const active = value !== undefined && value !== "";
  return (
    <div
      className={cx(
        "flex h-9 items-center rounded-lg border bg-surface text-sm",
        active ? "border-accent" : "border-border",
      )}
    >
      <select
        aria-label={`Filter by ${name}`}
        value={active ? String(value) : ""}
        onChange={(event) => column.setFilterValue(event.target.value || undefined)}
        className="h-full rounded-lg bg-transparent pr-1 pl-2.5"
      >
        <option value="">{name}: all</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label} ({count(option.value)})
          </option>
        ))}
      </select>
      {active ? (
        <button
          type="button"
          aria-label={`Clear the ${name} filter`}
          onClick={() => column.setFilterValue(undefined)}
          className="mr-1 rounded p-1 text-text-muted hover:text-text"
        >
          <X size={14} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

function ColumnsMenu<TData extends RowData>({ columns }: { columns: TableColumn<TData>[] }) {
  const hideable = columns.filter((c) => c.getCanHide() && !c.columnDef.meta?.alwaysVisible);
  if (hideable.length < 2) return null;
  return (
    <details className="relative">
      <summary className="inline-flex h-9 cursor-pointer list-none items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold hover:bg-surface-muted [&::-webkit-details-marker]:hidden">
        <Columns3 size={15} aria-hidden />
        <span className="hidden sm:inline">Columns</span>
      </summary>
      <div className="absolute right-0 z-20 mt-1 w-56 rounded-lg border border-border bg-surface p-2 shadow-lg">
        {hideable.map((column) => (
          <label
            key={column.id}
            className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-surface-muted"
          >
            <input
              type="checkbox"
              checked={column.getIsVisible()}
              onChange={column.getToggleVisibilityHandler()}
            />
            {label(column)}
          </label>
        ))}
      </div>
    </details>
  );
}
