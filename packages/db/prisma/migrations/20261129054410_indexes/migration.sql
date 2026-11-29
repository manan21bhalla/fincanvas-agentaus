-- CreateIndex
CREATE INDEX "agent_runs_space_id_started_at_idx" ON "agent_runs"("space_id", "started_at");

-- CreateIndex
CREATE INDEX "agent_runs_automation_id_idx" ON "agent_runs"("automation_id");

-- CreateIndex
CREATE INDEX "agent_runs_user_id_idx" ON "agent_runs"("user_id");

-- CreateIndex
CREATE INDEX "audit_log_space_id_created_at_idx" ON "audit_log"("space_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_table_name_row_id_idx" ON "audit_log"("table_name", "row_id");

-- CreateIndex
CREATE INDEX "audit_log_agent_run_id_idx" ON "audit_log"("agent_run_id");

-- CreateIndex
CREATE INDEX "audit_log_actor_user_id_idx" ON "audit_log"("actor_user_id");

-- CreateIndex
CREATE INDEX "automations_next_run_at_idx" ON "automations"("next_run_at");

-- CreateIndex
CREATE INDEX "automations_space_id_idx" ON "automations"("space_id");

-- CreateIndex
CREATE INDEX "boards_space_id_position_idx" ON "boards"("space_id", "position");

-- CreateIndex
CREATE INDEX "cards_board_id_idx" ON "cards"("board_id");

-- CreateIndex
CREATE INDEX "cards_chart_recipe_id_idx" ON "cards"("chart_recipe_id");

-- CreateIndex
CREATE INDEX "cards_goal_id_idx" ON "cards"("goal_id");

-- CreateIndex
CREATE INDEX "cards_document_id_idx" ON "cards"("document_id");

-- CreateIndex
CREATE INDEX "chart_recipe_spaces_space_id_idx" ON "chart_recipe_spaces"("space_id");

-- CreateIndex
CREATE INDEX "chart_recipes_space_id_idx" ON "chart_recipes"("space_id");

-- CreateIndex
CREATE INDEX "contacts_space_id_idx" ON "contacts"("space_id");

-- CreateIndex
CREATE INDEX "documents_space_id_status_idx" ON "documents"("space_id", "status");

-- CreateIndex
CREATE INDEX "documents_space_id_type_issued_on_idx" ON "documents"("space_id", "type", "issued_on");

-- CreateIndex
CREATE INDEX "documents_folder_id_idx" ON "documents"("folder_id");

-- CreateIndex
CREATE INDEX "documents_contact_id_idx" ON "documents"("contact_id");

-- CreateIndex
CREATE INDEX "documents_agent_run_id_idx" ON "documents"("agent_run_id");

-- CreateIndex
CREATE INDEX "entries_space_id_occurred_on_idx" ON "entries"("space_id", "occurred_on");

-- CreateIndex
CREATE INDEX "entries_category_id_occurred_on_idx" ON "entries"("category_id", "occurred_on");

-- CreateIndex
CREATE INDEX "entries_contact_id_occurred_on_idx" ON "entries"("contact_id", "occurred_on");

-- CreateIndex
CREATE INDEX "entries_source_document_id_idx" ON "entries"("source_document_id");

-- CreateIndex
CREATE INDEX "entries_agent_run_id_idx" ON "entries"("agent_run_id");

-- CreateIndex
CREATE INDEX "folders_space_id_idx" ON "folders"("space_id");

-- CreateIndex
CREATE INDEX "folders_parent_id_idx" ON "folders"("parent_id");

-- CreateIndex
CREATE INDEX "goals_space_id_status_idx" ON "goals"("space_id", "status");

-- CreateIndex
CREATE INDEX "memories_space_id_active_idx" ON "memories"("space_id", "active");

-- CreateIndex
CREATE INDEX "memories_agent_run_id_idx" ON "memories"("agent_run_id");

-- CreateIndex
CREATE INDEX "messages_space_id_created_at_idx" ON "messages"("space_id", "created_at");

-- CreateIndex
CREATE INDEX "messages_agent_run_id_idx" ON "messages"("agent_run_id");

-- CreateIndex
CREATE INDEX "space_links_to_space_id_idx" ON "space_links"("to_space_id");

-- CreateIndex
CREATE INDEX "spaces_owner_id_idx" ON "spaces"("owner_id");

-- CreateIndex
CREATE INDEX "tasks_space_id_status_due_on_idx" ON "tasks"("space_id", "status", "due_on");

-- CreateIndex
CREATE INDEX "tasks_document_id_idx" ON "tasks"("document_id");

-- CreateIndex
CREATE INDEX "tasks_agent_run_id_idx" ON "tasks"("agent_run_id");
