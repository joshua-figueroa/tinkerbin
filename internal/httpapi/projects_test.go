package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory/inventorytest"
	"github.com/joshua-figueroa/tinkerbin/internal/projects"
)

// projectsStub returns one canned project or error and records what it was asked.
type projectsStub struct {
	err     error
	project projects.Project
	calls   *[]string
	// Captured inputs, set by the call that received them.
	created     *projects.CreateInput
	details     *projects.DetailsInput
	newPart     *projects.NewPartInput
	partChange  *projects.PartChange
	toInventory *projects.AddToInventoryInput
	version     *int32
	returnParts **bool
	diagram     *projects.DiagramInput
	code        *projects.CodeInput
}

func (stub projectsStub) record(call string) {
	if stub.calls != nil {
		*stub.calls = append(*stub.calls, call)
	}
}

func (stub projectsStub) List(context.Context) ([]projects.Summary, error) {
	stub.record("List")
	return []projects.Summary{{ID: stub.project.ID, Title: stub.project.Title}}, stub.err
}
func (stub projectsStub) Get(context.Context, uuid.UUID) (projects.Project, error) {
	stub.record("Get")
	return stub.project, stub.err
}
func (stub projectsStub) Create(_ context.Context, input projects.CreateInput) (projects.Project, error) {
	stub.record("Create")
	if stub.created != nil {
		*stub.created = input
	}
	return stub.project, stub.err
}
func (stub projectsStub) UpdateDetails(_ context.Context, _ uuid.UUID, input projects.DetailsInput) (projects.Project, error) {
	stub.record("UpdateDetails")
	if stub.details != nil {
		*stub.details = input
	}
	return stub.project, stub.err
}
func (stub projectsStub) Delete(_ context.Context, _ uuid.UUID, returnParts *bool) error {
	stub.record("Delete")
	if stub.returnParts != nil {
		*stub.returnParts = returnParts
	}
	return stub.err
}
func (stub projectsStub) AddPart(_ context.Context, _ uuid.UUID, input projects.NewPartInput) (projects.Project, error) {
	stub.record("AddPart")
	if stub.newPart != nil {
		*stub.newPart = input
	}
	return stub.project, stub.err
}
func (stub projectsStub) ChangePart(_ context.Context, _, _ uuid.UUID, change projects.PartChange) (projects.Project, error) {
	stub.record("ChangePart")
	if stub.partChange != nil {
		*stub.partChange = change
	}
	return stub.project, stub.err
}
func (stub projectsStub) RemovePart(_ context.Context, _, _ uuid.UUID, version int32) (projects.Project, error) {
	stub.record("RemovePart")
	if stub.version != nil {
		*stub.version = version
	}
	return stub.project, stub.err
}
func (stub projectsStub) AddPartToInventory(_ context.Context, _, _ uuid.UUID, input projects.AddToInventoryInput) (projects.Project, error) {
	stub.record("AddPartToInventory")
	if stub.toInventory != nil {
		*stub.toInventory = input
	}
	return stub.project, stub.err
}
func (stub projectsStub) TakeParts(_ context.Context, _ uuid.UUID, version int32) (projects.Project, error) {
	stub.record("TakeParts")
	if stub.version != nil {
		*stub.version = version
	}
	return stub.project, stub.err
}
func (stub projectsStub) ReturnParts(_ context.Context, _ uuid.UUID, version int32) (projects.Project, error) {
	stub.record("ReturnParts")
	if stub.version != nil {
		*stub.version = version
	}
	return stub.project, stub.err
}
func (stub projectsStub) SaveDiagram(_ context.Context, _ uuid.UUID, input projects.DiagramInput) (projects.Project, error) {
	stub.record("SaveDiagram")
	if stub.diagram != nil {
		*stub.diagram = input
	}
	return stub.project, stub.err
}
func (stub projectsStub) SaveCode(_ context.Context, _ uuid.UUID, input projects.CodeInput) (projects.Project, error) {
	stub.record("SaveCode")
	if stub.code != nil {
		*stub.code = input
	}
	return stub.project, stub.err
}
func (stub projectsStub) ListComponentUses(context.Context, uuid.UUID) ([]projects.ComponentUse, error) {
	stub.record("ListComponentUses")
	return []projects.ComponentUse{{ProjectID: stub.project.ID, Title: stub.project.Title, HoldsParts: true}}, stub.err
}

func serveProjects(stub projects.Repository, method, path, body string) *httptest.ResponseRecorder {
	router := NewRouter(Dependencies{Projects: stub, Inventory: inventorytest.NewFakeRepository()})
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	return response
}

type errorResponse struct {
	Error struct {
		Code    string            `json:"code"`
		Message string            `json:"message"`
		Fields  map[string]string `json:"fields"`
		Details json.RawMessage   `json:"details"`
	} `json:"error"`
}

func decodeError(t *testing.T, response *httptest.ResponseRecorder) errorResponse {
	t.Helper()
	var decoded errorResponse
	if err := json.Unmarshal(response.Body.Bytes(), &decoded); err != nil {
		t.Fatalf("decode error body %q: %v", response.Body.String(), err)
	}
	return decoded
}

func TestProjectsHTTP_RoutesDecodeAndCallTheRepository(t *testing.T) {
	projectID, partID, componentID := uuid.New(), uuid.New(), uuid.New()
	project := projects.Project{ID: projectID, Title: "Blink", Status: projects.StatusPlanned, Version: 4, Parts: []projects.Part{}}
	base := "/api/projects/" + projectID.String()
	for _, testCase := range []struct {
		method, path, body string
		wantStatus         int
		wantCall           string
	}{
		{"GET", "/api/projects", "", 200, "List"},
		{"POST", "/api/projects", `{"title":"Blink"}`, 201, "Create"},
		{"GET", base, "", 200, "Get"},
		{"PUT", base, `{"title":"Blink","description":"","difficulty":"","status":"building","notes":"n","version":4}`, 200, "UpdateDetails"},
		{"DELETE", base, "", 204, "Delete"},
		{"POST", base + "/parts", `{"component_id":"` + componentID.String() + `","quantity":2,"version":4}`, 200, "AddPart"},
		{"PUT", base + "/parts/" + partID.String(), `{"quantity":3,"version":4}`, 200, "ChangePart"},
		{"DELETE", base + "/parts/" + partID.String() + "?version=4", "", 200, "RemovePart"},
		{"POST", base + "/parts/" + partID.String() + "/add-to-inventory", `{"name":"Buzzer","category":"actuator","quantity":2,"version":4}`, 200, "AddPartToInventory"},
		{"POST", base + "/take-parts", `{"version":4}`, 200, "TakeParts"},
		{"POST", base + "/return-parts", `{"version":4}`, 200, "ReturnParts"},
		{"PUT", base + "/diagram", `{"diagram":"{}","version":4}`, 200, "SaveDiagram"},
		{"PUT", base + "/diagram", `{"diagram":null,"version":4}`, 200, "SaveDiagram"},
		{"PUT", base + "/code", `{"files":[{"path":"blink.ino","content":"void setup() {}"}],"main_path":"blink.ino","version":4}`, 200, "SaveCode"},
		{"GET", "/api/components/" + componentID.String() + "/projects", "", 200, "ListComponentUses"},
	} {
		t.Run(testCase.method+" "+testCase.path, func(t *testing.T) {
			var calls []string
			response := serveProjects(projectsStub{project: project, calls: &calls}, testCase.method, testCase.path, testCase.body)
			if response.Code != testCase.wantStatus {
				t.Fatalf("status = %d, want %d, body %s", response.Code, testCase.wantStatus, response.Body.String())
			}
			if len(calls) != 1 || calls[0] != testCase.wantCall {
				t.Fatalf("calls = %v, want [%s]", calls, testCase.wantCall)
			}
		})
	}
}

func TestProjectsHTTP_PassesInputsThrough(t *testing.T) {
	projectID, partID, componentID := uuid.New(), uuid.New(), uuid.New()
	base := "/api/projects/" + projectID.String()

	var created projects.CreateInput
	serveProjects(projectsStub{created: &created}, "POST", "/api/projects",
		`{"title":"Alarm","description":"d","difficulty":"beginner","parts":[{"component_id":"`+componentID.String()+`","quantity":2}],"purchases":[{"name":"Buzzer","quantity":1}]}`)
	if created.Title != "Alarm" || created.Difficulty != "beginner" || len(created.Parts) != 1 || created.Parts[0].ComponentID != componentID || created.Parts[0].Quantity != 2 || len(created.Purchases) != 1 || created.Purchases[0].Name != "Buzzer" {
		t.Errorf("created = %+v", created)
	}

	var details projects.DetailsInput
	serveProjects(projectsStub{details: &details}, "PUT", base, `{"title":"Alarm","description":"d","difficulty":"","status":"finished","notes":"n","version":7}`)
	if details.Status != projects.StatusFinished || details.Notes != "n" || details.Version != 7 {
		t.Errorf("details = %+v", details)
	}

	var version int32
	serveProjects(projectsStub{version: &version}, "POST", base+"/take-parts", `{"version":9}`)
	if version != 9 {
		t.Errorf("take version = %d, want 9", version)
	}
	serveProjects(projectsStub{version: &version}, "DELETE", base+"/parts/"+partID.String()+"?version=11", "")
	if version != 11 {
		t.Errorf("remove version = %d, want 11", version)
	}

	for query, want := range map[string]*bool{"": nil, "?return_parts=true": ptr(true), "?return_parts=false": ptr(false)} {
		var returnParts *bool
		response := serveProjects(projectsStub{returnParts: &returnParts}, "DELETE", base+query, "")
		if response.Code != 204 || (want == nil) != (returnParts == nil) || (want != nil && *want != *returnParts) {
			t.Errorf("DELETE %q: status %d, returnParts = %v, want %v", query, response.Code, returnParts, want)
		}
	}
}

func ptr[T any](value T) *T { return &value }

func TestProjectsHTTP_RejectsBadRequestsBeforeTheRepository(t *testing.T) {
	projectID, partID := uuid.New(), uuid.New()
	base := "/api/projects/" + projectID.String()
	for _, testCase := range []struct {
		name, method, path, body string
		wantStatus               int
		wantCode                 string
	}{
		{"malformed JSON", "POST", "/api/projects", `{"title":`, 400, "invalid_json"},
		{"unknown field", "POST", "/api/projects", `{"title":"t","stock":5}`, 400, "invalid_json"},
		{"bad component ID", "POST", "/api/projects", `{"title":"t","parts":[{"component_id":"nope","quantity":1}]}`, 400, "invalid_json"},
		{"invalid create", "POST", "/api/projects", `{"title":"","purchases":[{"name":"Buzzer","quantity":0}]}`, 422, "validation_failed"},
		{"invalid details", "PUT", base, `{"title":"t","status":"done","version":1}`, 422, "validation_failed"},
		{"invalid new part", "POST", base + "/parts", `{"quantity":0,"version":1}`, 422, "validation_failed"},
		{"missing version", "POST", base + "/take-parts", `{}`, 422, "validation_failed"},
		{"missing version on remove", "DELETE", base + "/parts/" + partID.String(), "", 422, "validation_failed"},
		{"bad return_parts", "DELETE", base + "?return_parts=maybe", "", 422, "validation_failed"},
		{"diagram sent as an object", "PUT", base + "/diagram", `{"diagram":{"version":1},"version":1}`, 400, "invalid_json"},
		{"diagram without a version", "PUT", base + "/diagram", `{"diagram":"{}"}`, 422, "validation_failed"},
		{"code with a bad path", "PUT", base + "/code", `{"files":[{"path":"../x","content":""}],"main_path":"","version":1}`, 422, "validation_failed"},
		{"code without a version", "PUT", base + "/code", `{"files":[{"path":"a.ino","content":""}],"main_path":"a.ino"}`, 422, "validation_failed"},
		{"bad project ID", "GET", "/api/projects/nope", "", 404, "not_found"},
		{"bad part ID", "PUT", base + "/parts/nope", `{"quantity":1,"version":1}`, 404, "not_found"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			var calls []string
			response := serveProjects(projectsStub{calls: &calls}, testCase.method, testCase.path, testCase.body)
			if response.Code != testCase.wantStatus || decodeError(t, response).Error.Code != testCase.wantCode {
				t.Fatalf("response = %d %s, want %d %s", response.Code, response.Body.String(), testCase.wantStatus, testCase.wantCode)
			}
			if len(calls) != 0 {
				t.Errorf("repository was called: %v", calls)
			}
		})
	}
}

func TestProjectsHTTP_MapsRepositoryErrors(t *testing.T) {
	projectID, partID, componentID := uuid.New(), uuid.New(), uuid.New()
	for _, testCase := range []struct {
		name       string
		err        error
		wantStatus int
		wantCode   string
	}{
		{"missing project", projects.ErrNotFound, 404, "not_found"},
		{"missing part", projects.ErrPartNotFound, 404, "not_found"},
		{"stale version", projects.ErrProjectChanged, 409, "project_changed"},
		{"holds parts", projects.ErrHoldsParts, 409, "project_holds_parts"},
		{"held line", projects.ErrPartHeld, 409, "part_held"},
		{"validation", &projects.ValidationError{Fields: map[string]string{"parts[0].component_id": "is no longer in your inventory"}}, 422, "validation_failed"},
		{"short", &projects.InsufficientStockError{ShortParts: []projects.ShortPart{{PartID: partID, ComponentID: componentID, Name: "LED", Needed: 4, InStock: 1, Short: 3}}}, 409, "insufficient_stock"},
		{"stock limit", &projects.StockLimitError{ComponentNames: []string{"LED"}}, 409, "stock_limit"},
		{"unexpected", errors.New("synthetic-private-detail"), 500, "internal"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			response := serveProjects(projectsStub{err: testCase.err}, "POST", "/api/projects/"+projectID.String()+"/take-parts", `{"version":1}`)
			decoded := decodeError(t, response)
			if response.Code != testCase.wantStatus || decoded.Error.Code != testCase.wantCode {
				t.Fatalf("response = %d %s, want %d %s", response.Code, response.Body.String(), testCase.wantStatus, testCase.wantCode)
			}
			if strings.Contains(response.Body.String(), "synthetic-private-detail") {
				t.Errorf("response leaks the internal error: %s", response.Body.String())
			}
		})
	}

	t.Run("short parts are listed in details", func(t *testing.T) {
		stockError := &projects.InsufficientStockError{ShortParts: []projects.ShortPart{{PartID: partID, ComponentID: componentID, Name: "LED", Needed: 4, InStock: 1, Short: 3}}}
		response := serveProjects(projectsStub{err: stockError}, "POST", "/api/projects/"+projectID.String()+"/take-parts", `{"version":1}`)
		var details struct {
			ShortParts []projects.ShortPart `json:"short_parts"`
		}
		if err := json.Unmarshal(decodeError(t, response).Error.Details, &details); err != nil {
			t.Fatalf("decode details: %v", err)
		}
		if len(details.ShortParts) != 1 || details.ShortParts[0] != stockError.ShortParts[0] {
			t.Errorf("details = %+v", details)
		}
	})

	t.Run("validation fields are returned", func(t *testing.T) {
		response := serveProjects(projectsStub{err: &projects.ValidationError{Fields: map[string]string{"component_id": "is already in this project"}}}, "POST", "/api/projects", `{"title":"t"}`)
		if got := decodeError(t, response).Error.Fields["component_id"]; got != "is already in this project" {
			t.Errorf("fields[component_id] = %q", got)
		}
	})
}

func TestComponentDelete_RefusedWhileAProjectHoldsItsParts(t *testing.T) {
	repository := injectedRepository{Repository: inventorytest.NewFakeRepository(), deleteError: inventory.ErrInUse}
	router := NewRouter(Dependencies{Inventory: repository})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodDelete, "/api/components/"+uuid.New().String(), nil))
	if response.Code != http.StatusConflict || decodeError(t, response).Error.Code != "component_in_use" {
		t.Fatalf("response = %d %s, want 409 component_in_use", response.Code, response.Body.String())
	}
}

func TestProjectsHTTP_WiringAndCode(t *testing.T) {
	base := "/api/projects/" + uuid.New().String()

	var diagram projects.DiagramInput
	serveProjects(projectsStub{diagram: &diagram}, "PUT", base+"/diagram", `{"diagram":"{ \"version\": 1 }","from_ai_draft":true,"version":6}`)
	if diagram.Diagram == nil || *diagram.Diagram != `{ "version": 1 }` || !diagram.FromAIDraft || diagram.Version != 6 {
		t.Errorf("diagram input = %+v", diagram)
	}
	serveProjects(projectsStub{diagram: &diagram}, "PUT", base+"/diagram", `{"diagram":null,"version":7}`)
	if diagram.Diagram != nil || diagram.Version != 7 {
		t.Errorf("cleared diagram input = %+v", diagram)
	}

	var code projects.CodeInput
	saved := serveProjects(projectsStub{code: &code, project: projects.Project{Files: []projects.CodeFile{{Path: "blink.ino", Content: "x", IsMain: true}}}}, "PUT", base+"/code",
		`{"files":[{"path":"blink.ino","content":"void setup() {}\n"},{"path":"src/motor.h","content":""}],"main_path":"blink.ino","from_ai_draft":true,"version":8}`)
	wantFiles := []projects.CodeFileInput{{Path: "blink.ino", Content: "void setup() {}\n"}, {Path: "src/motor.h", Content: ""}}
	if !slices.Equal(code.Files, wantFiles) || code.MainPath != "blink.ino" || !code.FromAIDraft || code.Version != 8 {
		t.Errorf("code input = %+v", code)
	}
	var savedBody map[string]json.RawMessage
	if err := json.Unmarshal(saved.Body.Bytes(), &savedBody); err != nil {
		t.Fatalf("decode saved project: %v", err)
	}
	if string(savedBody["files"]) != `[{"path":"blink.ino","content":"x","is_main":true}]` || savedBody["code"] != nil || savedBody["code_filename"] != nil {
		t.Errorf("saved project body = %s", saved.Body.String())
	}
	badPath := serveProjects(projectsStub{}, "PUT", base+"/code", `{"files":[{"path":"a.ino","content":""},{"path":"A.ino","content":""}],"main_path":"a.ino","version":1}`)
	if badPath.Code != http.StatusUnprocessableEntity || decodeError(t, badPath).Error.Fields["files[1].path"] == "" {
		t.Errorf("clashing paths response = %d %s", badPath.Code, badPath.Body.String())
	}

	problems := []projects.DiagramProblem{{Path: "connections[2][1]", Message: `no part with id "led2"`}}
	response := serveProjects(projectsStub{err: &projects.DiagramError{Problems: problems}}, "PUT", base+"/diagram", `{"diagram":"{}","version":1}`)
	decoded := decodeError(t, response)
	var details struct {
		Problems []projects.DiagramProblem `json:"problems"`
	}
	if err := json.Unmarshal(decoded.Error.Details, &details); err != nil {
		t.Fatalf("decode details: %v", err)
	}
	if response.Code != http.StatusUnprocessableEntity || decoded.Error.Code != "invalid_diagram" || len(details.Problems) != 1 || details.Problems[0] != problems[0] {
		t.Fatalf("response = %d %s", response.Code, response.Body.String())
	}

	stale := serveProjects(projectsStub{err: projects.ErrProjectChanged}, "PUT", base+"/code", `{"files":[{"path":"a.ino","content":"x"}],"main_path":"a.ino","version":1}`)
	if stale.Code != http.StatusConflict || decodeError(t, stale).Error.Code != "project_changed" {
		t.Fatalf("stale response = %d %s", stale.Code, stale.Body.String())
	}
}

func TestProjectsHTTP_CodeFolderAtItsSizeLimitFitsInOneRequest(t *testing.T) {
	base := "/api/projects/" + uuid.New().String()
	// Line breaks double in size as JSON, so a full folder is a request well over 1 MiB.
	fullFile, err := json.Marshal(strings.Repeat("\n", 204800))
	if err != nil {
		t.Fatal(err)
	}
	files := make([]string, 5)
	for index := range files {
		files[index] = fmt.Sprintf(`{"path":"f%d.ino","content":%s}`, index, fullFile)
	}
	var code projects.CodeInput
	response := serveProjects(projectsStub{code: &code}, "PUT", base+"/code", `{"files":[`+strings.Join(files, ",")+`],"main_path":"f0.ino","version":1}`)
	if response.Code != http.StatusOK || len(code.Files) != 5 || len(code.Files[4].Content) != 204800 {
		t.Fatalf("full folder: status %d, %d files reached the repository, body %.200s", response.Code, len(code.Files), response.Body.String())
	}

	oversized := serveProjects(projectsStub{}, "PUT", base+"/code", `{"files":[{"path":"a.ino","content":"`+strings.Repeat("x", 9<<20)+`"}],"main_path":"a.ino","version":1}`)
	if oversized.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized request: status %d, want 413", oversized.Code)
	}
}
