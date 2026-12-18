import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

export default function TablePagination({
  currentPage = 1,
  pageSize = 100,
  pageCount = 1,
  totalItems = 0,
  setPage,
  setPageSize
}) {
  const isAll = pageSize >= 10000;
  const startIdx = isAll ? 1 : Math.min(totalItems, (currentPage - 1) * pageSize + 1);
  const endIdx = isAll ? totalItems : Math.min(totalItems, currentPage * pageSize);

  const PAGE_SIZES = [100, 250, 500];

  return (
    <div className="lp-table-pagination cc-pagination">
      <div className="cc-pagination__group">
        <span className="cc-pagination__label">Per page:</span>
        <div className="cc-pagination__track">
          {PAGE_SIZES.map((sz) => (
            <button
              key={sz}
              onClick={() => {
                setPageSize(sz);
                setPage(1);
              }}
              type="button"
              className={`cc-pagination__size${pageSize === sz && !isAll ? ' is-active' : ''}`}
            >
              {sz}
            </button>
          ))}
          <button
            onClick={() => {
              setPageSize(50000);
              setPage(1);
            }}
            type="button"
            className={`cc-pagination__size${isAll ? ' is-active' : ''}`}
          >
            All
          </button>
        </div>
      </div>

      <div className="cc-pagination__summary lp-tabular">
        {totalItems > 0 ? (
          <span>
            Showing <strong>{startIdx}</strong>–<strong>{endIdx}</strong> of <strong>{totalItems.toLocaleString()}</strong> leads
          </span>
        ) : (
          <span>0 leads</span>
        )}
      </div>

      {!isAll && pageCount > 1 && (
        <div className="cc-pagination__nav lp-tabular">
          <button onClick={() => setPage(1)} disabled={currentPage <= 1} type="button" className="cc-pagination__btn" title="First Page">
            <ChevronsLeft className="w-4 h-4" />
          </button>
          <button onClick={() => setPage(Math.max(1, currentPage - 1))} disabled={currentPage <= 1} type="button" className="cc-pagination__btn" title="Previous Page">
            <ChevronLeft className="w-4 h-4" />
          </button>

          <span className="cc-pagination__page">
            Page {currentPage} of {pageCount}
          </span>

          <button onClick={() => setPage(Math.min(pageCount, currentPage + 1))} disabled={currentPage >= pageCount} type="button" className="cc-pagination__btn" title="Next Page">
            <ChevronRight className="w-4 h-4" />
          </button>
          <button onClick={() => setPage(pageCount)} disabled={currentPage >= pageCount} type="button" className="cc-pagination__btn" title="Last Page">
            <ChevronsRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
