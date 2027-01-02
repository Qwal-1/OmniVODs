interface ChatListSettingProps {
  id: string;
  label: string;
  value: string;
  /** What the entries do, such as "3 ignored". Left out while the list is empty. */
  note?: string;
  placeholder: string;
  onChange: (value: string) => void;
}

/** A comma-separated list in the chat settings. */
export function ChatListSetting({ id, label, value, note, placeholder, onChange }: ChatListSettingProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-zinc-700 dark:text-zinc-200">
          {label}
        </label>
        {note && (
          <span className="chat-settings-note text-[10px] font-mono text-zinc-500 dark:text-zinc-400">{note}</span>
        )}
      </div>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-zinc-50 dark:bg-field border border-zinc-300 dark:border-zinc-700/80 rounded px-2 py-1 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
      />
    </div>
  );
}
