import { AddItemForm } from "./components/AddItemForm";
import { AskPanel } from "./components/AskPanel";
import { ItemList } from "./components/ItemList";
import { useItems } from "./hooks/useItems";

export function App() {
  const inbox = useItems();

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-5">
          <h1 className="text-2xl font-bold">AI Knowledge Inbox</h1>
          <p className="text-sm text-slate-600">Save notes and web pages, then ask questions answered from them with cited sources.</p>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-8 px-4 py-6 lg:grid-cols-2">
        <div className="space-y-6">
          <section aria-labelledby="add-heading" className="space-y-3">
            <h2 id="add-heading" className="text-lg font-semibold">
              Add to your inbox
            </h2>
            <AddItemForm onSaved={inbox.refresh} />
          </section>
          <ItemList
            items={inbox.items}
            status={inbox.status}
            error={inbox.error}
            hasMore={inbox.hasMore}
            onRefresh={inbox.refresh}
          />
        </div>
        <AskPanel />
      </main>
    </div>
  );
}
