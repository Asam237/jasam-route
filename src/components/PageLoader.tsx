import { Spinner } from "./ui";

export function PageLoader() {
  return (
    <div className="grid min-h-[40vh] place-items-center" aria-busy="true">
      <Spinner className="h-7 w-7" />
    </div>
  );
}
