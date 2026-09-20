You are a senior staff-level full-stack engineer, product architect, realtime systems engineer, UI/UX designer, security engineer, and DevOps engineer.

I want you to build a production-grade SaaS application from scratch based on the product specification below.

Do not treat this as a simple whiteboard app or a Figma clone.

The product is a real-time collaborative workspace that combines:

- Infinite collaborative canvas
- Digital notebook / whiteboard
- Real-time multi-user collaboration
- Live cursors and presence
- Voice/video communication
- Documents
- Spreadsheets
- Presentations
- Coding IDE/workspaces
- File management
- Comments and discussions
- Presentation mode
- Activity tracking
- Audit history
- Workspace permissions
- AI-powered activity supervision
- Classroom mode
- Remote-office collaboration

The core idea is:

"One shared playground where a team can talk, teach, explain, create, code, present, collaborate and track everything in real time without leaving the playground."

==================================================
1. PRODUCT VISION
==================================================

The application should feel like a very large physical cream-colored sketch notebook / digital workspace.

A playground is an infinite spatial environment.

Users can zoom in, zoom out and pan around the workspace.

Different people can work in different areas of the same playground.

For example:

Teacher creates:

"Physics — Gravitation"

and invites 30 students.

The teacher can teach directly on the playground.

The teacher can:

- write
- draw
- create diagrams
- add text
- create shapes
- add arrows
- upload images
- import files
- create documents
- create spreadsheets
- create presentations
- open coding environments
- explain concepts
- present content
- communicate through voice/video

Students can see everything in real time.

Students can:

- watch
- listen
- ask questions
- comment
- create content
- edit when permitted
- present when the teacher gives them presenter permission
- collaborate with other students
- work independently in their assigned area

The same product should work for:

1. Schools
2. Colleges
3. Online classes
4. Training institutes
5. Corporate teams
6. Remote offices
7. Software development teams
8. Workshops
9. Presentations
10. Collaborative projects

==================================================
2. CORE UX PRINCIPLE
==================================================

DO NOT design the application around permanent side panels.

The PLAYGROUND itself is the primary environment.

Documents, spreadsheets, presentations, IDEs, videos, files and other tools should appear inside the playground as workspace objects, frames, windows or overlays.

The experience should feel seamless.

The user should not feel like they left the playground when opening another tool.

Think:

"Operating system inside an infinite collaborative canvas."

Not:

"Whiteboard with several unrelated apps."

==================================================
3. MAIN APPLICATION STRUCTURE
==================================================

Create the following hierarchy:

Organization
    ↓
Workspace
    ↓
Projects / Classrooms
    ↓
Playground
    ↓
Collaborative objects / applications

Example:

Organization
 └── Chandigarh University
      └── CSE 8th Semester
           └── AI Project
                └── Playground

Another example:

Organization
 └── Company
      └── Engineering Team
           └── Product Alpha
                └── Playground

==================================================
4. AUTHENTICATION
==================================================

Implement production-quality authentication.

Support:

- Email/password
- Google OAuth
- Secure session management
- Email verification
- Password reset
- Logout
- Account settings
- Profile
- Avatar
- Display name

Design the system so additional authentication providers can be added later.

Use proper authorization checks on the backend.

Never rely only on frontend permission checks.

==================================================
5. WORKSPACES
==================================================

Users can create workspaces.

Workspace fields:

- name
- description
- avatar/logo
- owner
- members
- created_at
- updated_at
- settings

Workspace roles:

- Owner
- Admin
- Member
- Guest

Owner has complete control.

Admins have configurable management permissions.

Members have normal collaboration permissions.

Guests have limited access.

==================================================
6. PLAYGROUND CREATION
==================================================

A user with permission can create a playground.

Playground fields:

- id
- workspace_id
- name
- description
- owner_id
- created_at
- updated_at
- access settings
- collaboration settings
- communication settings
- AI supervision settings
- activity tracking settings

When creating a playground, show configuration options.

Example:

PLAYGROUND SETTINGS

General
Members
Permissions
Communication
Activity
AI Supervisor
Files
History

==================================================
7. INVITATION SYSTEM
==================================================

Playgrounds should be private by default.

Only invited users can enter.

Support:

- invite by email
- invite by user
- invite link
- revoke invite link
- remove participant
- invitation expiration
- role assignment

Do not allow random people to enter a private playground.

Use secure invitation tokens.

Backend must validate membership before allowing realtime connection.

==================================================
8. INFINITE PLAYGROUND
==================================================

The playground is the heart of the product.

Implement:

- infinite canvas
- pan
- zoom
- zoom to fit
- zoom to selection
- minimap
- grid toggle
- snap
- selection
- multi-selection
- copy/paste
- duplicate
- delete
- undo
- redo
- keyboard shortcuts

The visual style should resemble a huge premium cream-paper notebook.

Do not make it look like a generic whiteboard.

Use subtle paper texture if appropriate, but maintain performance.

Canvas should support thousands of objects.

==================================================
9. CANVAS TOOLKIT
==================================================

Create a professional toolbar.

Tools:

- Select
- Hand/Pan
- Text
- Pen
- Pencil
- Highlighter
- Line
- Arrow
- Rectangle
- Rounded rectangle
- Circle
- Ellipse
- Polygon
- Star
- Freeform shape
- Frame
- Sticky note
- Comment
- Image
- File
- Embed
- Connector
- Table
- Document
- Spreadsheet
- Presentation
- Code workspace

Support object:

- move
- resize
- rotate
- duplicate
- delete
- lock
- hide
- group
- ungroup
- bring forward
- send backward

==================================================
10. REAL-TIME COLLABORATION
==================================================

This is one of the most important parts.

Multiple users must be able to work simultaneously.

Example:

User A draws a circle.

User B sees it immediately.

User C moves another object.

User D edits text.

Everyone sees changes in real time.

Do not implement collaboration using naive polling.

Use a proper realtime architecture.

Evaluate and use an appropriate CRDT/OT architecture.

Prefer CRDT for collaborative document/canvas state where appropriate.

Use WebSockets / realtime channels for:

- presence
- cursors
- object updates
- selection
- typing state
- collaboration events

The system must handle:

- concurrent edits
- conflict resolution
- reconnect
- offline temporary state
- resynchronization
- ordering
- duplicate events
- network interruptions

==================================================
11. USER CURSORS
==================================================

Every active user gets:

- cursor
- name
- avatar
- user color
- current selection
- current active tool

Example:

Teacher cursor:

Teacher
  ↓

Student cursor:

Rahul
  ↓

Cursors must update in real time.

Cursor movement should not generate excessive database writes.

Use throttling / ephemeral realtime presence.

Do NOT permanently store every mouse movement.

==================================================
12. USER AREAS
==================================================

The canvas is infinite.

Users may naturally work in different areas.

The application should support:

- personal workspace regions
- assigned frames
- shared frames
- teacher area
- student area
- team area

A teacher can assign a region/frame to a student.

Example:

Rahul → Frame 12
Priya → Frame 13
Aman → Frame 14

Teacher can zoom out and see everyone's work.

==================================================
13. LIVE COMMUNICATION
==================================================

Add communication directly into the playground.

Support:

- voice
- video
- mute/unmute
- camera on/off
- participant list
- speaking indicator
- raise hand
- screen sharing
- chat
- optional recording architecture
- presenter mode

Use WebRTC for realtime audio/video where appropriate.

Do not create a completely separate meeting website.

Communication is part of the playground.

==================================================
14. VIDEO OVERLAY DESIGN
==================================================

IMPORTANT:

Do NOT create a permanent right-side video column that reduces the playground area.

Video feeds should appear as floating overlays on top of the playground viewport.

Example:

┌──────────────────────────────┐
│ Teacher video                │
├──────────────────────────────┤
│ Rahul video                  │
├──────────────────────────────┤
│ Priya video                  │
└──────────────────────────────┘

The overlay is positioned relative to the viewport, NOT the canvas.

When the user:

- zooms
- pans
- moves around

the video overlay stays in place.

If a participant turns their camera off:

their video card disappears.

Only participants with active cameras should occupy video cards.

If many cameras are enabled:

- stack intelligently
- allow collapse
- allow expand
- support scrolling
- prioritize active speaker
- prioritize presenter/teacher

==================================================
15. CAMERA PERMISSIONS
==================================================

The playground owner/admin can:

- request camera
- request microphone
- set camera-required policy
- manage communication permissions

IMPORTANT SECURITY RULE:

A teacher/admin cannot silently activate a student's physical camera without the browser/device permission required by the platform.

If teacher requests camera:

student gets a clear permission prompt.

Example:

"Teacher requested that you enable your camera."

[Turn Camera On]
[Decline]

If classroom policy requires camera usage, enforce the policy only within the capabilities allowed by browser/device permissions.

==================================================
16. TEACHER / HOST CONTROL
==================================================

The playground creator is the Host/Owner.

Host controls:

- remove participant
- mute participant where technically permitted
- manage participant permissions
- give presenter permission
- revoke presenter permission
- request camera
- request microphone
- restrict editing
- allow editing
- lock objects
- manage comments
- manage invitations
- manage AI supervisor
- view activity history
- view audit logs

Create a clean host control UI.

==================================================
17. PRESENTER MODE
==================================================

A teacher can become presenter.

A teacher can also temporarily give presenter control to a student.

Example:

Teacher:

"Rahul, explain this topic."

Teacher selects Rahul.

[Make Presenter]

Rahul becomes presenter.

Rahul can:

- move around the shared workspace
- write
- draw
- highlight
- present
- open documents
- open slides
- open code
- explain

Everyone sees Rahul's activity in real time.

Teacher can:

[Take Back Control]

at any time.

Presenter permissions should be temporary and revocable.

==================================================
18. FOLLOW PRESENTER
==================================================

When presentation mode is enabled:

Users can optionally follow the presenter viewport.

Support:

- Follow presenter
- Stop following
- Teacher-controlled follow mode

Example:

Teacher presents slide 4.

Everyone following teacher automatically sees slide 4.

Teacher moves to slide 5.

Everyone follows to slide 5.

==================================================
19. DOCUMENT EDITOR
==================================================

Build an integrated collaborative document editor.

It should feel similar to a modern Word-style editor.

Features:

- headings
- paragraphs
- bold
- italic
- underline
- lists
- tables
- links
- images
- comments
- basic page formatting
- collaborative editing
- version history
- autosave

Multiple users should be able to edit the same document.

Documents appear inside the playground.

==================================================
20. SPREADSHEET
==================================================

Build a spreadsheet workspace.

Support:

- cells
- rows
- columns
- formulas
- formatting
- basic functions
- copy/paste
- resize
- sorting
- filtering
- tables
- charts where practical
- collaborative editing
- version history

Users should be able to open a spreadsheet inside the playground.

==================================================
21. PRESENTATION EDITOR
==================================================

Build a PowerPoint-style presentation system.

Support:

- slides
- text
- images
- shapes
- layouts
- speaker notes
- slide navigation
- presentation mode
- collaborative editing

Support importing existing presentation files where technically feasible.

Support export to a common presentation-compatible format where feasible.

Do NOT claim native Microsoft compatibility unless it actually works.

==================================================
22. FILE IMPORT
==================================================

Users can import files into a playground.

Support common formats where feasible:

- DOCX
- XLSX
- PPTX
- PDF
- CSV
- TXT
- PNG
- JPG
- SVG
- ZIP
- source-code files

Imported files should become accessible from the playground.

Use proper object storage.

Do not store large files directly inside PostgreSQL.

==================================================
23. FILE MANAGEMENT
==================================================

Add:

- files
- folders
- rename
- move
- delete
- restore
- download
- upload
- search
- metadata
- file preview

Files can be attached to playground objects.

==================================================
24. CODING IDE
==================================================

Build an integrated coding workspace.

It should feel similar to a modern browser IDE.

Features:

- file tree
- tabs
- syntax highlighting
- editor
- terminal
- output
- search
- command palette
- multiple files
- project structure
- collaborative editing
- cursor presence
- code comments
- version history

Support common languages initially:

- JavaScript
- TypeScript
- Python
- Java
- C
- C++
- HTML
- CSS
- SQL

Architecture should allow more languages later.

==================================================
25. CODE EXECUTION SECURITY
==================================================

NEVER execute arbitrary user code directly on the main application server.

Use isolated sandbox/container execution.

Implement:

- CPU limits
- memory limits
- execution timeout
- filesystem isolation
- network restrictions
- process limits
- cleanup
- abuse protection

Treat code execution as an untrusted workload.

==================================================
26. CODE COLLABORATION
==================================================

Multiple developers can edit the same project.

Support:

- live cursor
- live text changes
- file creation
- file deletion
- file rename
- code comments
- activity tracking
- version history

Example:

Rahul edits main.py.

Priya sees the changes immediately.

==================================================
27. ACTIVITY FEED
==================================================

Create a live activity feed inspired by game event feeds.

The feed should appear as a compact floating overlay.

Example:

"Rahul created AutoCAD workspace"

"Priya uploaded structure.dwg"

"Aman opened Project Brief.pdf"

"Karan started Presentation mode"

"Neha added a comment"

The events should animate in and fade after a short period.

Do not make this visually distracting.

==================================================
28. ACTIVITY HISTORY
==================================================

Every meaningful user action should create an auditable activity event.

Examples:

- joined playground
- left playground
- created object
- edited object
- deleted object
- restored object
- uploaded file
- imported file
- created document
- edited document
- created spreadsheet
- edited spreadsheet
- created slide
- changed slide
- opened coding workspace
- created code file
- edited code
- ran code
- started presentation
- stopped presentation
- became presenter
- lost presenter permission
- asked question
- added comment
- submitted assignment

Do NOT store high-frequency ephemeral events like every cursor movement permanently.

Store meaningful state-changing events.

==================================================
29. AUDIT LOG
==================================================

Create a proper audit system.

Each important event should contain:

- event id
- workspace id
- playground id
- user id
- action
- target type
- target id
- timestamp
- metadata
- source
- previous state where appropriate
- new state where appropriate

Example:

{
  "user": "rahul",
  "action": "import_file",
  "target": "structure.dwg",
  "timestamp": "...",
  "metadata": {
      "application": "autocad",
      "objects_added": 148
  }
}

==================================================
30. HISTORY
==================================================

Allow admins/owners to inspect historical activity.

Filters:

- user
- date
- action
- application
- object
- file
- severity
- AI flag

Show timeline.

Example:

09:30 Assignment opened
09:31 AutoCAD launched
09:32 File imported
09:33 148 objects appeared
09:35 Minor modifications
09:41 Final submitted

==================================================
31. VERSION HISTORY
==================================================

Support version history for important objects.

Allow authorized users to:

- view versions
- compare versions
- restore version
- see author
- see timestamp

For documents, code and important canvas objects, maintain meaningful versions.

Do not create a database version for every keystroke.

Use snapshots/checkpoints intelligently.

==================================================
32. AI SUPERVISOR
==================================================

Create an optional AI Supervisor for a playground.

The owner can enable it while creating the playground.

Example:

AI Supervisor: ON

Teacher can give natural-language instructions.

Example:

"Students must create this AutoCAD structure themselves.
They should not import an existing completed model.
Alert me if activity strongly suggests that the instructions
were not followed."

The AI should convert these instructions into monitoring criteria.

==================================================
33. AI MONITORING
==================================================

The AI should analyze structured activity events.

It should NOT rely only on screen recording.

Use:

- activity events
- file imports
- object creation
- object counts
- edit history
- timestamps
- application events
- version history
- submission history
- collaboration events

Example:

Normal:

Opened AutoCAD
Created base geometry
Added dimensions
Created extrusion
Modified model
Saved project

AI assessment:

Likely compliant.

Suspicious:

Opened AutoCAD
Imported completed_structure.dwg
148 objects appeared immediately
Made small changes
Submitted

AI:

Possible assignment violation.

==================================================
34. AI ALERTS
==================================================

IMPORTANT:

Never automatically declare:

"Student cheated."

Instead use language like:

"Possible assignment violation detected."

or

"Activity is inconsistent with the assignment instructions."

Every alert should include:

- student
- task
- reason
- evidence
- confidence
- timestamp
- relevant events

Example:

AI ALERT

Student: Aman
Task: AutoCAD Structure

Possible violation detected.

Reason:
An existing DWG containing a large number of objects
was imported shortly after the assignment started.

Confidence: High

Evidence:
- existing DWG imported
- 148 objects appeared
- limited construction activity before submission

[Review Activity]
[View Workspace]
[D
ismiss]

==================================================
35. AI MUST NOT MAKE FINAL DISCIPLINARY DECISIONS
==================================================

The AI is an assistant.

Teacher/admin makes the final decision.

AI:

detects
↓
explains
↓
provides evidence
↓
alerts

Teacher:

reviews
↓
decides

Avoid false accusations.

Allow teacher to dismiss an alert.

Allow teacher to mark:

- Valid
- False positive
- Needs review

Use these outcomes to improve future rule interpretation.

==================================================
36. AI ASSIGNMENT RULES
==================================================

When creating an assignment, allow:

Assignment title

Instructions

Expected workflow

Restrictions

AI monitoring level

Alert threshold

Example:

Title:
AutoCAD Structure

Instructions:
Create the structure from scratch.

Restrictions:
Do not import an existing completed model.

Expected workflow:
Create geometry → dimensions → extrusion → save.

AI monitoring:
Enabled

Alert threshold:
High-confidence anomalies only

==================================================
37. AI SUMMARY
==================================================

Teacher should be able to ask:

"Summarize Rahul's work."

AI returns:

- time spent
- applications used
- major actions
- progress
- submitted files
- suspicious events if any
- collaboration activity
- assignment completion estimate

Example:

"Rahul worked for approximately 52 minutes.
He created the model primarily through native AutoCAD
operations and made 143 meaningful changes.
No strong evidence of an existing completed model
being imported was found."

Do not fabricate data.

If the system doesn't have enough evidence, say so.

==================================================
38. CLASSROOM MODE
==================================================

Create a dedicated classroom experience using the same playground architecture.

Teacher creates class.

Students join.

Teacher can:

- teach
- draw
- explain
- present
- ask students questions
- give presenter access
- monitor activity
- communicate
- share camera
- share screen

Students can:

- watch
- ask questions
- comment
- participate
- present when authorized
- collaborate

==================================================
39. STUDENT QUESTION SYSTEM
==================================================

Students should be able to ask questions directly in the playground.

Example:

A student selects a formula and adds:

"Sir, why is force changing here?"

Teacher gets a live notification.

Question can be:

- open
- answered
- resolved
- pinned

Teacher can highlight the related canvas object.

==================================================
40. REMOTE OFFICE MODE
==================================================

The exact same system should work for businesses.

Manager creates:

"Product Alpha — Engineering Room"

Team members join.

They can:

- discuss
- code
- review documents
- review designs
- analyze spreadsheets
- present
- track activity
- comment
- collaborate

Manager can give someone presenter access.

==================================================
41. UI DESIGN
==================================================

The UI should feel premium and modern.

Core visual identity:

- large cream paper playground
- dark readable UI chrome
- subtle borders
- clean typography
- minimal clutter
- smooth transitions
- modern floating panels
- compact overlays
- clear hierarchy

Avoid:

- generic SaaS dashboard appearance
- excessive cards
- excessive gradients
- excessive shadows
- clutter
- unnecessary sidebars

The playground should always feel like the main product.

==================================================
42. RESPONSIVE DESIGN
==================================================

Desktop is the primary target.

Also support:

- tablet
- smaller laptop screens

Mobile should provide a useful viewer/communication experience even if full editing is limited.

==================================================
43. DESIGN SYSTEM
==================================================

Create a reusable component system.

Components:

- buttons
- toolbars
- menus
- command palette
- dialogs
- popovers
- tooltips
- floating panels
- participant cards
- video cards
- activity feed
- notifications
- comments
- object inspector
- context menus
- file browser
- document editor
- spreadsheet
- presentation editor
- code editor
- AI alerts
- permission controls

==================================================
44. PERFORMANCE
==================================================

This product may have many users.

Design for:

- 1 user
- 10 users
- 50 users
- 100+ users

Do not assume only 5 users.

Optimize:

- cursor updates
- presence
- canvas rendering
- object updates
- WebSocket traffic
- database writes
- activity event ingestion
- video bandwidth
- file storage

Use event batching/throttling where appropriate.

==================================================
45. REALTIME ARCHITECTURE
==================================================

Separate realtime data into categories.

EPHEMERAL:

- cursor
- mouse position
- typing indicator
- active speaker
- presence

Do not persist these continuously.

PERSISTENT:

- canvas object changes
- document changes
- code changes
- file changes
- comments
- permissions
- activity events
- versions

Use the appropriate storage mechanism for each.

==================================================
46. DATABASE
==================================================

Use PostgreSQL or another production-grade relational database.

Create a clean schema.

At minimum:

users
organizations
workspaces
workspace_members
playgrounds
playground_members
invitations
canvas_objects
canvas_frames
documents
document_versions
spreadsheets
spreadsheet_versions
presentations
presentation_slides
code_projects
code_files
files
folders
comments
activity_events
audit_logs
ai_rules
ai_alerts
assignments
assignment_submissions
permissions
sessions

Use indexes appropriately.

Use foreign keys.

Use soft deletion where useful.

==================================================
47. STORAGE
==================================================

Use object storage for files.

Do not store large files directly in PostgreSQL.

Support:

- upload
- download
- preview
- signed URLs
- access control
- file metadata
- virus/malware scanning architecture where appropriate

==================================================
48. SECURITY
==================================================

Security is a first-class requirement.

Implement:

- backend authorization
- role-based access
- tenant isolation
- secure file access
- signed URLs
- input validation
- rate limiting
- CSRF protection where applicable
- XSS protection
- SQL injection protection
- secure WebSocket authentication
- invitation token security
- secure code execution
- audit logs

Never trust client-provided user IDs or permission claims.

==================================================
49. MULTI-TENANCY
==================================================

Organizations must be isolated.

A user from Organization A must never access:

- Organization B data
- Organization B files
- Organization B playgrounds
- Organization B activity logs

even if they manipulate API requests.

Enforce authorization at the backend/data layer.

==================================================
50. NOTIFICATIONS
==================================================

Implement in-app notifications.

Examples:

- playground invitation
- presenter permission
- camera request
- question
- comment
- AI alert
- assignment update
- mention

Architecture should allow email notifications later.

==================================================
51. SEARCH
==================================================

Global search should eventually support:

- playgrounds
- documents
- files
- comments
- users
- activity
- code
- assignments

Start with a solid search architecture rather than hardcoding it.

==================================================
52. COMMAND PALETTE
==================================================

Create a powerful command palette.

Example:

Ctrl/Cmd + K

Commands:

Create document
Create spreadsheet
Create presentation
Create code workspace
Upload file
Invite member
Start presentation
Start voice
Start camera
Make presenter
View activity
Open AI Supervisor
Search playground
Zoom to fit

==================================================
53. CONTEXTUAL WORKSPACE
==================================================

If the user selects a document:

show document actions.

If they select a spreadsheet:

show spreadsheet actions.

If they select code:

show coding actions.

Do not overload the global UI with every possible control.

==================================================
54. FILE IMPORT / OFFICE COMPATIBILITY
==================================================

Use realistic compatibility.

Do not attempt to illegally clone proprietary Microsoft software.

Build your own editors and use legitimate open standards/libraries.

Support import/export using appropriate libraries.

If exact feature parity is impossible:

implement a useful subset and clearly architect extension points.

==================================================
55. AUTOSAVE
==================================================

Everything should autosave.

Users should not need a Save button for normal collaborative state.

Show subtle status:

Saved
Saving...
Offline
Reconnecting...

==================================================
56. OFFLINE / RECONNECT
==================================================

Handle temporary internet loss.

When disconnected:

- preserve local changes
- show Offline status
- queue supported changes
- reconnect automatically
- synchronize
- resolve conflicts

Do not silently lose user work.

==================================================
57. ERROR HANDLING
==================================================

Never show raw stack traces to users.

Use friendly messages.

Log technical details securely.

Provide useful recovery actions.

==================================================
58. OBSERVABILITY
==================================================

Implement architecture for:

- structured logging
- error tracking
- metrics
- realtime connection monitoring
- database monitoring
- background job monitoring
- AI job monitoring

==================================================
59. BACKGROUND JOBS
==================================================

Some operations should be asynchronous.

Examples:

- file processing
- document conversion
- AI analysis
- virus scanning
- indexing
- export generation
- code execution
- activity aggregation

Use a job queue architecture where appropriate.

==================================================
60. AI ARCHITECTURE
==================================================

Do not tightly couple the product to a single AI provider.

Create an AI abstraction layer.

Example:

AIProvider
 ├── Provider A
 ├── Provider B
 └── Provider C

Allow future model switching.

The AI layer should support:

- rule interpretation
- activity analysis
- summaries
- anomaly detection
- assignment analysis
- natural-language workspace queries

==================================================
61. AI PRIVACY
==================================================

Only send the minimum required data to AI services.

Do not expose unnecessary personal information.

Do not secretly monitor users.

Workspace participants should know when AI supervision is enabled and what categories of activity are being analyzed.

==================================================
62. ACTIVITY EVENT ARCHITECTURE
==================================================

Create an event-based activity system.

Example:

User action
   ↓
Application event
   ↓
Event bus
   ├── realtime feed
   ├── activity database
   ├── audit log
   └── AI analyzer

This makes the system scalable.

==================================================
63. IMPORTANT EVENT TYPES
==================================================

Define a typed event system.

Examples:

USER_JOINED
USER_LEFT
OBJECT_CREATED
OBJECT_UPDATED
OBJECT_DELETED
OBJECT_RESTORED
FILE_UPLOADED
FILE_IMPORTED
DOCUMENT_CREATED
DOCUMENT_UPDATED
SHEET_UPDATED
SLIDE_CREATED
SLIDE_UPDATED
CODE_FILE_CREATED
CODE_FILE_UPDATED
CODE_EXECUTED
COMMENT_CREATED
QUESTION_CREATED
PRESENTER_STARTED
PRESENTER_STOPPED
PERMISSION_CHANGED
CAMERA_ENABLED
CAMERA_DISABLED
SCREEN_SHARE_STARTED
SCREEN_SHARE_STOPPED
ASSIGNMENT_STARTED
ASSIGNMENT_SUBMITTED
AI_ALERT_CREATED

==================================================
64. ADMIN DASHBOARD
==================================================

Create an admin/owner dashboard.

Show:

- members
- active users
- playgrounds
- activity
- AI alerts
- assignments
- files
- permissions
- communication settings

Example:

CLASSROOM ANALYTICS

Students: 32
Active: 29
Completed: 24
Needs Review: 3

AI Flags:

Aman — possible existing-file submission
Riya — unusual bulk code insertion

==================================================
65. USER ACTIVITY PROFILE
==================================================

Admin can open:

Student → Activity

Show:

- total activity
- time active
- apps used
- files created
- files imported
- assignments
- comments
- questions
- AI flags
- timeline

==================================================
66. DO NOT BUILD A FAKE DEMO
==================================================

This is extremely important.

Do not create fake buttons that don't work.

Do not create fake realtime indicators.

Do not create fake AI alerts.

Do not hardcode fake users as the actual implementation.

Use real architecture.

If a feature cannot be fully implemented in the current phase, create a clear abstraction/interface and mark the unfinished part honestly.

==================================================
67. DEVELOPMENT STRATEGY
==================================================

Build this in phases.

PHASE 1:

Foundation

- project setup
- authentication
- database
- organizations
- workspaces
- playground creation
- invitations
- permissions

PHASE 2:

Infinite canvas

- pan
- zoom
- objects
- shapes
- text
- drawing
- frames
- undo/redo
- save/load

PHASE 3:

Realtime

- WebSocket/realtime infrastructure
- presence
- cursors
- collaborative object changes
- conflict resolution
- reconnect

PHASE 4:

Communication

- voice
- video
- participant overlay
- chat
- screen sharing
- presenter mode

PHASE 5:

Productivity tools

- documents
- spreadsheets
- presentations
- file management

PHASE 6:

Coding

- IDE
- file tree
- editor
- terminal
- sandboxed execution
- realtime code collaboration

PHASE 7:

Activity system

- live feed
- event bus
- audit log
- history
- versions

PHASE 8:

AI Supervisor

- assignment rules
- activity analysis
- alerts
- summaries
- evidence timeline

PHASE 9:

Admin/analytics

- dashboard
- user activity
- AI review
- reporting

PHASE 10:

Hardening

- security
- performance
- testing
- observability
- deployment
- scaling

==================================================
68. TECH STACK
==================================================

Choose a modern production stack.

Preferred direction:

Frontend:
React
TypeScript
Next.js where appropriate
Tailwind CSS
modern component library

Canvas:
Use a mature canvas/rendering library or build a performant canvas abstraction.

Realtime:
WebSockets / appropriate realtime infrastructure
CRDT where appropriate

Backend:
TypeScript/Node.js or another strongly typed production backend

Database:
PostgreSQL

Cache/realtime support:
Redis or appropriate equivalent where needed

Storage:
S3-compatible object storage

Authentication:
secure OAuth + email authentication

Voice/video:
WebRTC

Code execution:
isolated containers/sandboxes

AI:
provider abstraction

You may change individual technologies if you have a strong technical reason.

Do not introduce unnecessary complexity.

==================================================
69. PROJECT STRUCTURE
==================================================

Use a clean monorepo architecture if appropriate.

Example:

apps/
  web/
  realtime/
  worker/
  code-runner/

packages/
  ui/
  canvas/
  collaboration/
  database/
  auth/
  activity/
  ai/
  permissions/
  file-storage/
  editor/
  spreadsheet/
  presentation/
  code-editor/

Adapt this structure based on actual implementation.

==================================================
70. TESTING
==================================================

Write real tests.

Unit tests:

- permissions
- event processing
- data validation
- collaboration logic
- AI rule parsing

Integration tests:

- authentication
- invitations
- playground access
- file upload
- activity tracking

Realtime tests:

- multiple clients
- concurrent editing
- reconnect
- presence

Security tests:

- unauthorized playground access
- cross-tenant access
- permission escalation
- invalid invitation tokens

End-to-end tests:

- teacher creates classroom
- student joins
- teacher draws
- student sees drawing
- teacher gives presenter access
- student presents
- activity gets recorded
- AI receives activity
- AI creates alert when appropriate

==================================================
71. SEED / DEVELOPMENT MODE
==================================================

Create development seed data.

Include:

Teacher
Student 1
Student 2
Student 3

Example playground:

"Physics Classroom"

Create sample:

- notes
- diagram
- presentation
- code workspace
- activity

But keep seeded data clearly separated from production behavior.

==================================================
72. DOCUMENTATION
==================================================

Create:

README.md

ARCHITECTURE.md

DATABASE.md

REALTIME.md

SECURITY.md

AI_SUPERVISOR.md

DEPLOYMENT.md

CONTRIBUTING.md

Document important architectural decisions.

==================================================
73. ENVIRONMENT VARIABLES
==================================================

Create a proper .env.example.

Never hardcode:

- API keys
- secrets
- database passwords
- OAuth secrets
- AI keys
- storage credentials
- WebRTC secrets

==================================================
74. DEPLOYMENT
==================================================

Design deployment for production.

Separate:

- frontend
- API
- realtime service
- workers
- code execution
- database
- storage
- cache

Provide local development instructions and production deployment instructions.

==================================================
75. SCALABILITY
==================================================

Architect for horizontal scaling.

Realtime server must not assume one process.

Use shared state/pub-sub where necessary.

Database should use indexes and efficient queries.

Activity ingestion should be asynchronous where appropriate.

Do not write every realtime cursor movement to PostgreSQL.

==================================================
76. IMPORTANT PRODUCT BEHAVIOR
==================================================

Example classroom:

Teacher creates playground.

Teacher invites 30 students.

Students join.

Everyone sees:

- same canvas
- each other's cursors
- active participants
- permitted camera overlays
- live activity

Teacher writes:

"Newton's Second Law"

Everyone sees it instantly.

Teacher draws diagram.

Everyone sees it.

Student asks a question.

Teacher sees it.

Teacher says:

"Rahul, explain this."

Teacher gives Rahul presenter permission.

Rahul enters the same workspace.

Rahul writes and draws.

Everyone sees Rahul's changes.

Rahul's camera appears in the floating video overlay if enabled.

Teacher takes back control.

Everything is recorded in activity history.

==================================================
77. IMPORTANT OFFICE BEHAVIOR
==================================================

Manager creates:

"Product Alpha"

Developer opens code workspace.

Designer opens design/document workspace.

Another employee opens spreadsheet.

Manager can zoom out and see the entire project workspace.

Manager says:

"Rahul, explain the API."

Rahul becomes presenter.

He opens code.

He explains it.

Everyone sees the same code live.

Activity is recorded.

==================================================
78. IMPORTANT AI CHEATING EXAMPLE
==================================================

Assignment:

"Create this AutoCAD structure yourself."

Student A:

opens AutoCAD
creates geometry
adds dimensions
modifies structure
submits

AI:

No strong violation detected.

Student B:

opens AutoCAD
imports completed DWG
large number of objects appear
small changes
submits

AI:

Possible violation.

Show evidence.

Do not automatically punish the student.

==================================================
79. USER EXPERIENCE PRIORITY
==================================================

Prioritize:

1. Real-time collaboration
2. Canvas performance
3. Simplicity
4. Seamless tools
5. Permissions
6. Activity history
7. Communication
8. AI supervision

Do not sacrifice realtime reliability for visual effects.

==================================================
80. FINAL BUILD RULE
==================================================

Do not attempt to generate the entire enormous application in one uncontrolled pass.

Work systematically.

First inspect the existing repository.

If the repository is empty, initialize the project.

Then:

1. Create architecture.
2. Create database schema.
3. Create authentication.
4. Create workspace/playground.
5. Build canvas.
6. Add realtime.
7. Add collaboration.
8. Add communication.
9. Add productivity tools.
10. Add IDE.
11. Add activity system.
12. Add AI supervisor.
13. Add admin.
14. Test.
15. Harden.
16. Document.
17. Prepare deployment.

After each major phase:

- run tests
- run type checks
- run lint
- fix errors
- verify the feature actually works
- update documentation

Do not move forward while the previous foundation is fundamentally broken.

==================================================
81. FIRST TASK
==================================================

Before writing a large amount of code:

1. Inspect the repository.
2. Identify existing files and technologies.
3. Determine whether this is a new project or an existing project.
4. Create a detailed implementation plan.
5. Identify technical risks.
6. Identify which features require external services.
7. Identify which features should be implemented in-house.
8. Propose the final architecture.
9. Then begin implementation.

Do not ask me unnecessary questions that can be answered through reasonable engineering decisions.

Make sensible defaults.

If a major architectural decision genuinely requires a choice, explain the options briefly and choose the most practical production-ready option.

==================================================
82. QUALITY BAR
==================================================

The final product should feel like a serious SaaS product, not a hackathon prototype.

It should be:

- fast
- responsive
- secure
- realtime
- scalable
- maintainable
- accessible
- visually polished
- modular
- testable

The core experience must feel like:

"Figma + collaborative classroom + Google Meet + Office + browser IDE + activity intelligence"

but with the PLAYGROUND as the central experience.

The most important idea is:

ONE PLAYGROUND.

Everything happens inside it.

Users should be able to enter one playground and:

Talk.
See each other.
Write.
Draw.
Present.
Code.
Create documents.
Create spreadsheets.
Create presentations.
Upload files.
Ask questions.
Give presentations.
Collaborate.
Track activity.
Review history.
And, when enabled, use AI to analyze whether assignment instructions appear to have been followed.

Build this as a real product architecture, not a visual mockup.