-- Channel is authoritative for legacy reminders. This does not schedule or send messages.
UPDATE reminders SET type = channel::text::reminder_type_enum
WHERE type::text <> channel::text;
