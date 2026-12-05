namespace Koa.Response

structure FramingState where
  hasLength : Bool
  hasTransferEncoding : Bool

def ValidFraming (state : FramingState) : Prop :=
  state.hasTransferEncoding = true → state.hasLength = false

def completeHeaderUpdate (nativeWrite : FramingState → FramingState)
    (state : FramingState) : FramingState :=
  let written := nativeWrite state
  if written.hasTransferEncoding then { written with hasLength := false } else written

def completeHeaderBatch (updates : List (FramingState → FramingState))
    (state : FramingState) : FramingState :=
  updates.foldl (fun current nativeWrite => completeHeaderUpdate nativeWrite current) state

theorem header_update_has_valid_framing (nativeWrite : FramingState → FramingState)
    (state : FramingState) : ValidFraming (completeHeaderUpdate nativeWrite state) := by
  unfold completeHeaderUpdate ValidFraming
  cases nativeWrite state with
  | mk _ transferEncoding =>
    cases transferEncoding with
    | false => intro impossible; cases impossible
    | true => intro _; rfl

theorem header_batch_preserves_framing (updates : List (FramingState → FramingState))
    (state : FramingState) (valid : ValidFraming state) :
    ValidFraming (completeHeaderBatch updates state) := by
  induction updates generalizing state with
  | nil => exact valid
  | cons nativeWrite rest ih =>
    exact ih (completeHeaderUpdate nativeWrite state)
      (header_update_has_valid_framing nativeWrite state)

end Koa.Response
