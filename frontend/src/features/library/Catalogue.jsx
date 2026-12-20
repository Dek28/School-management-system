import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Input, Select } from '../../components/ui/Field.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { Table } from '../finance/common.jsx';

const blank = {
  title: '',
  isbn: '',
  authors: '',
  publisher: '',
  category: '',
  publishedYear: '',
  language: '',
};
const LABELS = {
  title: 'Title',
  isbn: 'ISBN',
  authors: 'Authors (separated by ;)',
  publisher: 'Publisher',
  category: 'Category',
  publishedYear: 'Year',
  language: 'Language',
};

function BookForm({ book, onSaved }) {
  const [form, setForm] = useState(
    book
      ? Object.fromEntries(
          Object.keys(blank).map((k) => [
            k,
            k === 'authors' ? book.authors.join('; ') : (book[k] ?? ''),
          ]),
        )
      : blank,
  );
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault();
    setError('');
    const body = {
      ...form,
      authors: form.authors
        .split(';')
        .map((a) => a.trim())
        .filter(Boolean),
      publishedYear: form.publishedYear ? Number(form.publishedYear) : null,
      ...(book && { version: book.version }),
    };
    try {
      const { data } = await api(book ? `/library/books/${book.id}` : '/library/books', {
        method: book ? 'PUT' : 'POST',
        body,
      });
      if (!book) setForm(blank);
      onSaved(data);
    } catch (err) {
      setError(err.details?.[0]?.message ?? err.message);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-3 sm:grid-cols-3">
      {Object.keys(blank).map((k) => (
        <FormField key={k} label={LABELS[k]} required={k === 'title'}>
          {(a) => (
            <Input
              {...a}
              value={form[k]}
              onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}
            />
          )}
        </FormField>
      ))}
      {error && (
        <div className="sm:col-span-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="sm:col-span-3">
        <Button type="submit">{book ? 'Save changes' : 'Add book'}</Button>
      </div>
    </form>
  );
}

function Copies({ bookId, manage, onChanged }) {
  const book = useApi(`/library/books/${bookId}`);
  const [form, setForm] = useState({ count: '1', shelf: '', price: '' });
  const [error, setError] = useState('');
  if (!book.data) return <p className="text-sm text-muted">Loading…</p>;
  const b = book.data;
  const call = async (path, method, body) => {
    setError('');
    try {
      await api(path, { method, body });
      book.reload();
      onChanged();
    } catch (err) {
      setError(err.details?.[0]?.message ?? err.message);
    }
  };
  const update = (c, change) =>
    call(`/library/copies/${c.id}`, 'PUT', {
      version: c.version,
      shelf: c.shelf,
      condition: c.condition,
      status: c.status,
      price: c.price,
      ...change,
    });

  return (
    <Panel title={`Copies of ${b.title}`}>
      <div className="space-y-3">
        {error && <Alert>{error}</Alert>}
        <Table
          empty="No copies yet."
          head={[
            { label: 'Accession / barcode' },
            { label: 'Shelf' },
            { label: 'Condition' },
            { label: 'Status' },
          ]}
          rows={b.copyList.map((c) => ({
            key: c.id,
            cells: [
              c.barcode === c.accessionNumber
                ? c.accessionNumber
                : `${c.accessionNumber} / ${c.barcode}`,
              c.shelf ?? '—',
              c.condition === 'GOOD' ? 'Good' : 'Damaged',
              manage && c.status !== 'ON_LOAN' ? (
                <Select
                  key="s"
                  aria-label={`Status of ${c.accessionNumber}`}
                  value={c.status}
                  onChange={(e) => update(c, { status: e.target.value })}
                  className="w-auto!"
                >
                  <option value="AVAILABLE">Available</option>
                  <option value="LOST">Lost</option>
                  <option value="WITHDRAWN">Withdrawn</option>
                </Select>
              ) : (
                c.status.replace('_', ' ').toLowerCase()
              ),
            ],
          }))}
        />
        {manage && (
          <>
            <form
              className="grid gap-3 sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                call(`/library/books/${b.id}/copies`, 'POST', {
                  count: Number(form.count),
                  shelf: form.shelf,
                  price: form.price || null,
                });
              }}
            >
              {[
                ['count', 'How many copies'],
                ['shelf', 'Shelf'],
                ['price', 'Price of one (if lost)'],
              ].map(([k, label]) => (
                <FormField key={k} label={label}>
                  {(a) => (
                    <Input
                      {...a}
                      value={form[k]}
                      onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}
                    />
                  )}
                </FormField>
              ))}
              <div className="self-end">
                <Button type="submit">Add copies</Button>
              </div>
            </form>
            <BookForm
              key={b.version}
              book={b}
              onSaved={() => {
                book.reload();
                onChanged();
              }}
            />
          </>
        )}
      </div>
    </Panel>
  );
}

export function Catalogue() {
  const { me } = useAuth();
  const manage = me.permissions.includes('library.manage');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const books = useApi(`/library/books${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`);

  return (
    <div className="space-y-3">
      {manage && (
        <Panel title="Add a book">
          <BookForm
            onSaved={(b) => {
              books.reload();
              setOpen(b.id);
            }}
          />
        </Panel>
      )}
      <Input
        aria-label="Search the catalogue"
        placeholder="Title, author, category or ISBN"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {books.error && <Alert>{books.error.message}</Alert>}
      <Panel title="Catalogue" bodyClassName="p-0">
        <Table
          empty="No books found."
          head={[
            { label: 'Title' },
            { label: 'Authors' },
            { label: 'Category' },
            { label: 'Available', end: true },
          ]}
          rows={(books.data ?? []).map((b) => ({
            key: b.id,
            cells: [
              <button
                key="t"
                type="button"
                className="text-start text-primary underline"
                onClick={() => setOpen(b.id)}
              >
                {b.title}
              </button>,
              b.authors.join(', '),
              b.category ?? '—',
              `${b.available} of ${b.copies}`,
            ],
          }))}
        />
      </Panel>
      {open && <Copies key={open} bookId={open} manage={manage} onChanged={books.reload} />}
    </div>
  );
}
