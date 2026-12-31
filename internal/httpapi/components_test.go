package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory"
	"github.com/joshua-figueroa/tinkerbin/internal/inventory/inventorytest"
)

type injectedRepository struct {
	inventory.Repository
	listError   error
	getError    error
	createError error
	updateError error
	deleteError error
	adjustError error
}

func (repository injectedRepository) List(ctx context.Context, filter inventory.ListFilter) ([]inventory.Component, error) {
	if repository.listError != nil {
		return nil, repository.listError
	}
	return repository.Repository.List(ctx, filter)
}

func (repository injectedRepository) Get(ctx context.Context, id uuid.UUID) (inventory.Component, error) {
	if repository.getError != nil {
		return inventory.Component{}, repository.getError
	}
	return repository.Repository.Get(ctx, id)
}

func (repository injectedRepository) Create(ctx context.Context, input inventory.ComponentInput) (inventory.Component, error) {
	if repository.createError != nil {
		return inventory.Component{}, repository.createError
	}
	return repository.Repository.Create(ctx, input)
}

func (repository injectedRepository) Update(ctx context.Context, id uuid.UUID, input inventory.ComponentInput) (inventory.Component, error) {
	if repository.updateError != nil {
		return inventory.Component{}, repository.updateError
	}
	return repository.Repository.Update(ctx, id, input)
}

func (repository injectedRepository) Delete(ctx context.Context, id uuid.UUID) error {
	if repository.deleteError != nil {
		return repository.deleteError
	}
	return repository.Repository.Delete(ctx, id)
}

func (repository injectedRepository) AdjustQuantity(ctx context.Context, id uuid.UUID, location string, delta int32) (inventory.Component, error) {
	if repository.adjustError != nil {
		return inventory.Component{}, repository.adjustError
	}
	return repository.Repository.AdjustQuantity(ctx, id, location, delta)
}

func newComponentRouter(repository inventory.Repository) http.Handler {
	return NewRouter(Dependencies{Inventory: repository})
}

func request(t *testing.T, router http.Handler, method, target, body string) *httptest.ResponseRecorder {
	t.Helper()
	recorder := httptest.NewRecorder()
	var requestBody *strings.Reader
	if body == "" {
		requestBody = strings.NewReader("")
	} else {
		requestBody = strings.NewReader(body)
	}
	router.ServeHTTP(recorder, httptest.NewRequest(method, target, requestBody))
	return recorder
}

type testErrorBody struct {
	Error struct {
		Code    string            `json:"code"`
		Message string            `json:"message"`
		Fields  map[string]string `json:"fields"`
	} `json:"error"`
}

func assertAPIError(t *testing.T, response *httptest.ResponseRecorder, status int, code string) testErrorBody {
	t.Helper()
	if response.Code != status {
		t.Fatalf("status = %d, want %d; body=%s", response.Code, status, response.Body.String())
	}
	if got := response.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
		t.Fatalf("Content-Type = %q, want JSON", got)
	}
	var body testErrorBody
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode API error body: %v", err)
	}
	if body.Error.Code != code {
		t.Fatalf("error code = %q, want %q", body.Error.Code, code)
	}
	if body.Error.Message == "" {
		t.Error("error message is empty")
	}
	return body
}

func seedComponent(t *testing.T, repository *inventorytest.FakeRepository, input inventory.ComponentInput) inventory.Component {
	t.Helper()
	component, err := repository.Create(context.Background(), input)
	if err != nil {
		t.Fatalf("seed repository: %v", err)
	}
	return component
}

func TestCreateComponent_Created(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	response := request(t, newComponentRouter(repository), http.MethodPost, "/api/components", `{"name":"  HC-SR04  ","category":"sensor","stock":[{"location":" Main Bin ","quantity":3},{"location":"Desk","quantity":2}]}`)
	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201; body=%s", response.Code, response.Body.String())
	}
	var component inventory.Component
	if err := json.Unmarshal(response.Body.Bytes(), &component); err != nil {
		t.Fatalf("decode component: %v", err)
	}
	if component.Name != "HC-SR04" || component.Quantity != 5 || len(component.Stock) != 2 || component.Stock[0].Location != "Main Bin" {
		t.Errorf("component = %+v", component)
	}
	if got, want := response.Header().Get("Location"), "/api/components/"+component.ID.String(); got != want {
		t.Errorf("Location = %q, want %q", got, want)
	}
}

func TestCreateComponent_ValidationFailed(t *testing.T) {
	response := request(t, newComponentRouter(inventorytest.NewFakeRepository()), http.MethodPost, "/api/components", `{"name":" ","category":"sensor"}`)
	body := assertAPIError(t, response, http.StatusUnprocessableEntity, "validation_failed")
	if _, ok := body.Error.Fields["name"]; !ok {
		t.Errorf("error fields = %#v, want name", body.Error.Fields)
	}
}

func TestCreateComponent_UnknownFieldIsInvalidJSON(t *testing.T) {
	response := request(t, newComponentRouter(inventorytest.NewFakeRepository()), http.MethodPost, "/api/components", `{"name":"x","colour":"red"}`)
	assertAPIError(t, response, http.StatusBadRequest, "invalid_json")
}

func TestCreateComponent_BodyTooLarge(t *testing.T) {
	body := `{"name":"Sensor","category":"sensor","notes":"` + strings.Repeat("x", maxRequestBodyBytes) + `"}`
	response := request(t, newComponentRouter(inventorytest.NewFakeRepository()), http.MethodPost, "/api/components", body)
	assertAPIError(t, response, http.StatusRequestEntityTooLarge, "payload_too_large")
}

func TestCreateComponent_SpecsMustBeObject(t *testing.T) {
	response := request(t, newComponentRouter(inventorytest.NewFakeRepository()), http.MethodPost, "/api/components", `{"name":"Sensor","category":"sensor","specs":[1,2]}`)
	body := assertAPIError(t, response, http.StatusUnprocessableEntity, "validation_failed")
	if _, ok := body.Error.Fields["specs"]; !ok {
		t.Errorf("error fields = %#v, want specs", body.Error.Fields)
	}
}

func TestGetComponent_MalformedIDIsNotFound(t *testing.T) {
	response := request(t, newComponentRouter(inventorytest.NewFakeRepository()), http.MethodGet, "/api/components/not-a-uuid", "")
	assertAPIError(t, response, http.StatusNotFound, "not_found")
}

func TestGetComponent_Missing(t *testing.T) {
	response := request(t, newComponentRouter(inventorytest.NewFakeRepository()), http.MethodGet, "/api/components/"+uuid.NewString(), "")
	assertAPIError(t, response, http.StatusNotFound, "not_found")
}

func TestGetComponent_OK(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	component := seedComponent(t, repository, inventory.ComponentInput{Name: "Sensor", Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Quantity: 3}}})
	response := request(t, newComponentRouter(repository), http.MethodGet, "/api/components/"+component.ID.String(), "")
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", response.Code, response.Body.String())
	}
	var fetched inventory.Component
	if err := json.Unmarshal(response.Body.Bytes(), &fetched); err != nil {
		t.Fatalf("decode component: %v", err)
	}
	if fetched.ID != component.ID || fetched.Name != component.Name || fetched.Quantity != component.Quantity {
		t.Errorf("fetched component = %+v, want %+v", fetched, component)
	}
}

func TestListComponents_PassesFilter(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	seedComponent(t, repository, inventory.ComponentInput{Name: "Arduino Nano", Category: inventory.CategorySensor})
	seedComponent(t, repository, inventory.ComponentInput{Name: "Arduino Nano Board", Category: inventory.CategoryMicrocontroller})
	response := request(t, newComponentRouter(repository), http.MethodGet, "/api/components?q=Nano&category=sensor", "")
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", response.Code, response.Body.String())
	}
	var body struct {
		Components []inventory.Component `json:"components"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode list response: %v", err)
	}
	if len(body.Components) != 1 || body.Components[0].Name != "Arduino Nano" {
		t.Errorf("components = %#v, want only the matching sensor", body.Components)
	}
}

func TestListComponents_FiltersByPlaceAndCountsEachPlace(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	seedComponent(t, repository, inventory.ComponentInput{Name: "Arduino Uno", Category: inventory.CategoryMicrocontroller, Stock: []inventory.StockLine{{Location: "Main Bin", Quantity: 2}, {Location: "Shield Kit", Quantity: 1}}})
	seedComponent(t, repository, inventory.ComponentInput{Name: "DHT11", Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Location: "Main Bin", Quantity: 4}}})
	seedComponent(t, repository, inventory.ComponentInput{Name: "Loose LED", Category: inventory.CategoryPassive, Stock: []inventory.StockLine{{Quantity: 7}}})

	everyPlace := []inventory.PlaceCount{{Location: "Main Bin", Kinds: 2}, {Location: "", Kinds: 1}, {Location: "Shield Kit", Kinds: 1}}
	for _, test := range []struct {
		url        string
		wantNames  []string
		wantPieces int64
	}{
		{url: "/api/components", wantNames: []string{"Arduino Uno", "DHT11", "Loose LED"}, wantPieces: 14},
		{url: "/api/components?place=Main+Bin", wantNames: []string{"Arduino Uno", "DHT11"}, wantPieces: 6},
		{url: "/api/components?place=Shield+Kit", wantNames: []string{"Arduino Uno"}, wantPieces: 1},
		{url: "/api/components?place=", wantNames: []string{"Loose LED"}, wantPieces: 7},
		{url: "/api/components?place=Nowhere", wantNames: []string{}, wantPieces: 0},
	} {
		response := request(t, newComponentRouter(repository), http.MethodGet, test.url, "")
		if response.Code != http.StatusOK {
			t.Fatalf("%s: status = %d, want 200; body=%s", test.url, response.Code, response.Body.String())
		}
		var body struct {
			Components   []inventory.Component  `json:"components"`
			TotalPieces  int64                  `json:"total_pieces"`
			KindsByPlace []inventory.PlaceCount `json:"kinds_by_place"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatalf("%s: decode list response: %v", test.url, err)
		}
		names := []string{}
		for _, component := range body.Components {
			names = append(names, component.Name)
		}
		if !reflect.DeepEqual(names, test.wantNames) {
			t.Errorf("%s: names = %#v, want %#v", test.url, names, test.wantNames)
		}
		if body.TotalPieces != test.wantPieces {
			t.Errorf("%s: total_pieces = %d, want %d", test.url, body.TotalPieces, test.wantPieces)
		}
		if !reflect.DeepEqual(body.KindsByPlace, everyPlace) {
			t.Errorf("%s: kinds_by_place = %+v, want %+v", test.url, body.KindsByPlace, everyPlace)
		}
	}
}

func TestListComponents_ReturnsOnePageWithTotalsForEveryMatch(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	seedComponent(t, repository, inventory.ComponentInput{Name: "A resistor", Category: inventory.CategoryPassive, Stock: []inventory.StockLine{{Quantity: 10}}})
	seedComponent(t, repository, inventory.ComponentInput{Name: "B capacitor", Category: inventory.CategoryPassive, Stock: []inventory.StockLine{{Quantity: 5}}})
	seedComponent(t, repository, inventory.ComponentInput{Name: "C sensor", Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Quantity: 1}}})

	for _, test := range []struct {
		url       string
		wantNames []string
	}{
		{url: "/api/components?page=1&page_size=2", wantNames: []string{"A resistor", "B capacitor"}},
		{url: "/api/components?page=2&page_size=2", wantNames: []string{"C sensor"}},
		{url: "/api/components?page=3&page_size=2", wantNames: []string{}},
		{url: "/api/components", wantNames: []string{"A resistor", "B capacitor", "C sensor"}},
	} {
		response := request(t, newComponentRouter(repository), http.MethodGet, test.url, "")
		if response.Code != http.StatusOK {
			t.Fatalf("%s: status = %d, want 200; body=%s", test.url, response.Code, response.Body.String())
		}
		var body struct {
			Components      []inventory.Component `json:"components"`
			TotalKinds      int64                 `json:"total_kinds"`
			TotalPieces     int64                 `json:"total_pieces"`
			KindsByCategory map[string]int64      `json:"kinds_by_category"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatalf("%s: decode list response: %v", test.url, err)
		}
		names := []string{}
		for _, component := range body.Components {
			names = append(names, component.Name)
		}
		if !reflect.DeepEqual(names, test.wantNames) {
			t.Errorf("%s: names = %#v, want %#v", test.url, names, test.wantNames)
		}
		if body.Components == nil {
			t.Errorf("%s: components is null, want an array", test.url)
		}
		if body.TotalKinds != 3 || body.TotalPieces != 16 {
			t.Errorf("%s: totals = %d kinds, %d pieces, want 3 and 16", test.url, body.TotalKinds, body.TotalPieces)
		}
		if want := map[string]int64{"passive": 2, "sensor": 1}; !reflect.DeepEqual(body.KindsByCategory, want) {
			t.Errorf("%s: kinds_by_category = %#v, want %#v", test.url, body.KindsByCategory, want)
		}
	}
}

func TestListComponents_RejectsBadPaging(t *testing.T) {
	for _, test := range []struct {
		url   string
		field string
	}{
		{url: "/api/components?page=0", field: "page"},
		{url: "/api/components?page=two", field: "page"},
		{url: "/api/components?page=1000001", field: "page"},
		{url: "/api/components?page_size=0", field: "page_size"},
		{url: "/api/components?page_size=101", field: "page_size"},
	} {
		response := request(t, newComponentRouter(inventorytest.NewFakeRepository()), http.MethodGet, test.url, "")
		body := assertAPIError(t, response, http.StatusUnprocessableEntity, "validation_failed")
		if _, ok := body.Error.Fields[test.field]; !ok {
			t.Errorf("%s: error fields = %#v, want %s", test.url, body.Error.Fields, test.field)
		}
	}
}

func TestListComponents_UnknownCategory(t *testing.T) {
	response := request(t, newComponentRouter(inventorytest.NewFakeRepository()), http.MethodGet, "/api/components?category=widget", "")
	body := assertAPIError(t, response, http.StatusUnprocessableEntity, "validation_failed")
	if _, ok := body.Error.Fields["category"]; !ok {
		t.Errorf("error fields = %#v, want category", body.Error.Fields)
	}
}

func TestUpdateComponent_OK(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	component := seedComponent(t, repository, inventory.ComponentInput{Name: "Old", Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Quantity: 1}}})
	response := request(t, newComponentRouter(repository), http.MethodPut, "/api/components/"+component.ID.String(), `{"name":"New","category":"actuator"}`)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", response.Code, response.Body.String())
	}
	var updated inventory.Component
	if err := json.Unmarshal(response.Body.Bytes(), &updated); err != nil {
		t.Fatalf("decode updated component: %v", err)
	}
	if updated.Name != "New" || updated.Category != inventory.CategoryActuator || updated.Quantity != 1 {
		t.Errorf("updated component = %+v", updated)
	}
}

func TestUpdateComponent_RefusesStock(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	component := seedComponent(t, repository, inventory.ComponentInput{Name: "Old", Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Quantity: 1}}})
	response := request(t, newComponentRouter(repository), http.MethodPut, "/api/components/"+component.ID.String(), `{"name":"New","category":"sensor","stock":[{"location":"Desk","quantity":0}]}`)
	body := assertAPIError(t, response, http.StatusUnprocessableEntity, "validation_failed")
	if body.Error.Fields["stock"] == "" {
		t.Errorf("error fields = %#v, want stock", body.Error.Fields)
	}
	if unchanged, err := repository.Get(t.Context(), component.ID); err != nil || unchanged.Name != "Old" {
		t.Errorf("component after refused update = %+v, %v", unchanged, err)
	}
}

func TestCreateComponent_NameAlreadyInInventory(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	existing := seedComponent(t, repository, inventory.ComponentInput{Name: "Arduino UNO R3", Category: inventory.CategoryMicrocontroller, Stock: []inventory.StockLine{{Location: "Main Bin", Quantity: 1}}})
	response := request(t, newComponentRouter(repository), http.MethodPost, "/api/components", `{"name":"arduino uno r3","category":"microcontroller","stock":[{"location":"Shield Kit","quantity":1}]}`)
	body := assertAPIError(t, response, http.StatusConflict, "component_exists")
	if body.Error.Fields["name"] == "" {
		t.Errorf("error fields = %#v, want name", body.Error.Fields)
	}
	var envelope struct {
		Error struct {
			Details struct {
				ExistingComponentID uuid.UUID `json:"existing_component_id"`
			} `json:"details"`
		} `json:"error"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil || envelope.Error.Details.ExistingComponentID != existing.ID {
		t.Errorf("existing_component_id = %s, %v; want %s", envelope.Error.Details.ExistingComponentID, err, existing.ID)
	}
}

func TestAdjustQuantity_InOnePlace(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	component := seedComponent(t, repository, inventory.ComponentInput{Name: "Arduino UNO R3", Category: inventory.CategoryMicrocontroller, Stock: []inventory.StockLine{{Location: "Main Bin", Quantity: 1}}})
	router := newComponentRouter(repository)
	target := "/api/components/" + component.ID.String() + "/quantity-adjustments"

	response := request(t, router, http.MethodPost, target, `{"delta":1,"location":"Shield Kit"}`)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", response.Code, response.Body.String())
	}
	var updated inventory.Component
	if err := json.Unmarshal(response.Body.Bytes(), &updated); err != nil {
		t.Fatalf("decode adjusted component: %v", err)
	}
	want := []inventory.StockLine{{Location: "Main Bin", Quantity: 1}, {Location: "Shield Kit", Quantity: 1}}
	if updated.Quantity != 2 || !slices.Equal(updated.Stock, want) {
		t.Errorf("adjusted component = quantity %d, stock %+v; want 2, %+v", updated.Quantity, updated.Stock, want)
	}

	assertAPIError(t, request(t, router, http.MethodPost, target, `{"delta":-2,"location":"Shield Kit"}`), http.StatusConflict, "insufficient_quantity")
	tooLong := strings.Repeat("l", 121)
	body := assertAPIError(t, request(t, router, http.MethodPost, target, `{"delta":1,"location":"`+tooLong+`"}`), http.StatusUnprocessableEntity, "validation_failed")
	if body.Error.Fields["location"] == "" {
		t.Errorf("error fields = %#v, want location", body.Error.Fields)
	}
}

func TestMoveStock(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	component := seedComponent(t, repository, inventory.ComponentInput{Name: "LED", Category: inventory.CategoryPassive, Stock: []inventory.StockLine{{Location: "Main Bin", Quantity: 10}}})
	router := newComponentRouter(repository)
	target := "/api/components/" + component.ID.String() + "/stock-moves"

	response := request(t, router, http.MethodPost, target, `{"from":"Main Bin","to":"Desk","quantity":4}`)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", response.Code, response.Body.String())
	}
	var moved inventory.Component
	if err := json.Unmarshal(response.Body.Bytes(), &moved); err != nil {
		t.Fatalf("decode moved component: %v", err)
	}
	want := []inventory.StockLine{{Location: "Main Bin", Quantity: 6}, {Location: "Desk", Quantity: 4}}
	if moved.Quantity != 10 || !slices.Equal(moved.Stock, want) {
		t.Errorf("moved component = quantity %d, stock %+v; want 10, %+v", moved.Quantity, moved.Stock, want)
	}

	body := assertAPIError(t, request(t, router, http.MethodPost, target, `{"from":"Desk","to":"Desk","quantity":1}`), http.StatusUnprocessableEntity, "validation_failed")
	if body.Error.Fields["to"] == "" {
		t.Errorf("error fields = %#v, want to", body.Error.Fields)
	}
	assertAPIError(t, request(t, router, http.MethodPost, target, `{"from":"Desk","to":"Shelf","quantity":5}`), http.StatusConflict, "insufficient_quantity")
}

func TestDeleteComponent_NoContent(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	component := seedComponent(t, repository, inventory.ComponentInput{Name: "Sensor", Category: inventory.CategorySensor})
	response := request(t, newComponentRouter(repository), http.MethodDelete, "/api/components/"+component.ID.String(), "")
	if response.Code != http.StatusNoContent || response.Body.Len() != 0 {
		t.Fatalf("DELETE status=%d body=%q, want 204 and empty body", response.Code, response.Body.String())
	}
}

func TestAdjustQuantity_Insufficient(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	component := seedComponent(t, repository, inventory.ComponentInput{Name: "Sensor", Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Quantity: 1}}})
	response := request(t, newComponentRouter(repository), http.MethodPost, "/api/components/"+component.ID.String()+"/quantity-adjustments", `{"delta":-2}`)
	assertAPIError(t, response, http.StatusConflict, "insufficient_quantity")
}

func TestAdjustQuantity_OK(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	component := seedComponent(t, repository, inventory.ComponentInput{Name: "Sensor", Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Quantity: 1}}})
	response := request(t, newComponentRouter(repository), http.MethodPost, "/api/components/"+component.ID.String()+"/quantity-adjustments", `{"delta":2}`)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", response.Code, response.Body.String())
	}
	var updated inventory.Component
	if err := json.Unmarshal(response.Body.Bytes(), &updated); err != nil {
		t.Fatalf("decode adjusted component: %v", err)
	}
	if updated.Quantity != 3 {
		t.Errorf("quantity = %d, want 3", updated.Quantity)
	}
}

func TestAdjustQuantity_ZeroDelta(t *testing.T) {
	repository := inventorytest.NewFakeRepository()
	component := seedComponent(t, repository, inventory.ComponentInput{Name: "Sensor", Category: inventory.CategorySensor, Stock: []inventory.StockLine{{Quantity: 1}}})
	response := request(t, newComponentRouter(repository), http.MethodPost, "/api/components/"+component.ID.String()+"/quantity-adjustments", `{"delta":0}`)
	body := assertAPIError(t, response, http.StatusUnprocessableEntity, "validation_failed")
	if _, ok := body.Error.Fields["delta"]; !ok {
		t.Errorf("error fields = %#v, want delta", body.Error.Fields)
	}
}

func TestListCategories(t *testing.T) {
	response := request(t, newComponentRouter(inventorytest.NewFakeRepository()), http.MethodGet, "/api/categories", "")
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", response.Code)
	}
	var body struct {
		Categories []inventory.Category `json:"categories"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode categories: %v", err)
	}
	if len(body.Categories) != len(inventory.AllCategories) {
		t.Fatalf("categories = %#v, want %#v", body.Categories, inventory.AllCategories)
	}
	for index, category := range inventory.AllCategories {
		if body.Categories[index] != category {
			t.Errorf("category[%d] = %q, want %q", index, body.Categories[index], category)
		}
	}
}

func TestRouter_RepositoryFailuresMapToInternal(t *testing.T) {
	tests := []struct {
		name   string
		method string
		path   string
		body   string
		repo   injectedRepository
	}{
		{name: "list", method: http.MethodGet, path: "/api/components", repo: injectedRepository{listError: errors.New("list failed")}},
		{name: "create", method: http.MethodPost, path: "/api/components", body: `{"name":"Sensor","category":"sensor"}`, repo: injectedRepository{createError: errors.New("create failed")}},
		{name: "get", method: http.MethodGet, path: "/api/components/" + uuid.NewString(), repo: injectedRepository{getError: errors.New("get failed")}},
		{name: "update", method: http.MethodPut, path: "/api/components/" + uuid.NewString(), body: `{"name":"Sensor","category":"sensor"}`, repo: injectedRepository{updateError: errors.New("update failed")}},
		{name: "delete", method: http.MethodDelete, path: "/api/components/" + uuid.NewString(), repo: injectedRepository{deleteError: errors.New("delete failed")}},
		{name: "quantity adjustment", method: http.MethodPost, path: "/api/components/" + uuid.NewString() + "/quantity-adjustments", body: `{"delta":1}`, repo: injectedRepository{adjustError: errors.New("adjust failed")}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			test.repo.Repository = inventorytest.NewFakeRepository()
			response := request(t, newComponentRouter(test.repo), test.method, test.path, test.body)
			assertAPIError(t, response, http.StatusInternalServerError, "internal")
		})
	}
}

func TestRouter_RepositoryValidationErrorMapsToValidationFailed(t *testing.T) {
	repository := injectedRepository{Repository: inventorytest.NewFakeRepository(), createError: &inventory.ValidationError{Fields: map[string]string{"name": "invalid"}}}
	response := request(t, newComponentRouter(repository), http.MethodPost, "/api/components", `{"name":"Sensor","category":"sensor"}`)
	body := assertAPIError(t, response, http.StatusUnprocessableEntity, "validation_failed")
	if body.Error.Fields["name"] != "invalid" {
		t.Errorf("error fields = %#v", body.Error.Fields)
	}
}

func TestRouter_RepositoryNotFoundAndInsufficientErrorsMap(t *testing.T) {
	repository := injectedRepository{Repository: inventorytest.NewFakeRepository(), getError: inventory.ErrNotFound}
	response := request(t, newComponentRouter(repository), http.MethodGet, "/api/components/"+uuid.NewString(), "")
	assertAPIError(t, response, http.StatusNotFound, "not_found")

	repository.getError = nil
	repository.adjustError = fmt.Errorf("wrapped: %w", inventory.ErrInsufficientQuantity)
	response = request(t, newComponentRouter(repository), http.MethodPost, "/api/components/"+uuid.NewString()+"/quantity-adjustments", `{"delta":-1}`)
	assertAPIError(t, response, http.StatusConflict, "insufficient_quantity")
}
