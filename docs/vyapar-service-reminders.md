# Service Reminders & After-Sales

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-service-reminders-gap.md) · [Delivery plan](planning/VYAPAR_SERVICE_REMINDERS_GAP_PLAN.md)

**A service reminder follows a customer and an item.** The [inventory study](vyapar-inventory.md) found a service period in days, gated by settings and feature access. The `SendBulkServiceReminder` component includes customer or service search, service name and due information.

The WhatsApp selection handler deselects a newly selected row when it has no phone number or the selection exceeds the configured limit. The submission handler also checks for an empty selection. Message construction includes a mobile number, text, an image template and a reminder reference.

**Open questions** — No numerical batch limit, guaranteed delivery, automatic rescheduling rule or proof of completed service was established. See the [messaging research](vyapar-business-communication.md) for the distinction between selected recipients and delivery outcomes.
