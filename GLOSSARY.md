# Headways Workspace

Headways separates work done on behalf of a person from work done on behalf of an organization. Both use the same concepts for organizing work, but their resources are separate.

## Language

**Personal workspace**:
The workspace where agents act on behalf of users. It includes both private work and work shared with others under existing permissions.
_Avoid_: Individual workspace, private workspace

**Organization workspace**:
The workspace where agents act on behalf of one organization. Its workstreams, routines, knowledge bases, and skills are separate from the personal workspace. Limited links and action cards do not grant access to the workspace itself.
_Avoid_: Admin workspace

**Organization agent identity**:
The non-human identity shared by agent runs in one organization workspace. It is distinct from the people who configure, start, or approve the work.
_Avoid_: Admin identity

**Organization connection**:
A connection that represents the organization to an external service rather than representing an individual user.
_Avoid_: Admin credentials

**Routine run**:
Any run launched by a routine, whether it runs as a job or starts an interactive conversation. This includes manually started jobs and share-link conversation launches.

**Routine job**:
A repeatable execution of a routine’s configured work, whether started automatically or by someone choosing **Run this job now**. People can answer its pending cards but cannot steer it, including by replying to a messaging notification.

**Routine conversation**:
An interactive session a person explicitly starts from a routine. Participants can take the conversation beyond the routine’s starting task, within its configured access.

**Routine rerun**:
A new routine job that replays an earlier run's starting input on the current published routine. For a source document it uses the current contents of the same document, not a historical copy.
_Avoid_: Resume, retry the same run

**Ad hoc workstream**:
A workstream an admin starts directly in the organization workspace. It supports an interactive conversation for exploratory work, including building and testing skills and routines.

**Routine run collaborator**:
An active human organization member with access to an Organization routine's runs, through an individual or team-derived run grant, an active share link, or messaging enrollment. The active roster is the single audience and access grant for every thread in the routine's run-home workstream, including admin-created manual threads. It excludes service accounts, is not implied by routine ownership or admin role, and grants no configuration or full workstream access.

**Limited organization workstream row**:
A derived, expandable row in Personal Workstreams, shown under All and Inbox, that groups the threads of an Organization routine's run home where an active run collaborator has an unresolved non-start card. One row per run home; it has no workstream navigation or actions, is excluded from Personal and Shared counts and sidebar recents, and is hidden when the workstream is archived. It is not a workstream copy or a grant of access.
_Formerly_: Personal action entry

**Approval mention**:
An @mention that draws a person's attention to work that needs human approval. It neither assigns the work nor changes who may approve it.
_Avoid_: Approval assignment
