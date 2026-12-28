import { cx } from '../ui/cx.ts'
import { TONES } from './tones.ts'

export function Heat({
  label,
  rows,
  columns,
  grid,
  title,
}: {
  label: string
  rows: string[]
  columns: string[]
  grid: number[][]
  title: (row: number, column: number, value: number) => string
}) {
  const top = Math.max(0.01, ...grid.flat())
  return (
    <div className="relative overflow-x-auto">
      <table aria-label={label} className="w-full min-w-[640px] table-fixed border-separate border-spacing-[3px] text-xs">
        <thead>
          <tr>
            <th className="w-10" />
            {columns.map((column, index) => (
              <th key={column} scope="col" className="num h-5 text-left font-normal text-faint">
                {index % 3 === 0 ? column : <span className="sr-only">{column}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.map((values, row) => (
            <tr key={rows[row]}>
              <th scope="row" className="text-left font-normal text-faint">
                {rows[row]}
              </th>
              {values.map((value, column) => (
                <td
                  key={column}
                  title={title(row, column, value)}
                  className={cx('h-7 rounded-sm', value === 0 && 'bg-raise/60')}
                  style={
                    value > 0
                      ? { background: `color-mix(in oklab, ${TONES.ok} ${Math.round(18 + (value / top) * 82)}%, var(--color-ground))` }
                      : undefined
                  }
                >
                  <span className="sr-only">{title(row, column, value)}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
